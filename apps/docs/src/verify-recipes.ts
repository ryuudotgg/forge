import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
	access,
	mkdtemp,
	readdir,
	readFile,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright-core";
import { projectFiles } from "../../../tests/scenarios/src/byte-identity.ts";

const run = promisify(execFile);
async function fixture(page: Page, root: string, section: string) {
	const cwd = await mkdtemp(join(root, "fixture-"));
	const pending = page.waitForEvent("download");
	await page.locator(`#${section} a[download]`).click();

	const download = await pending;
	await run("tar", ["-xzf", await download.path(), "-C", cwd]);
	return cwd;
}

async function command(
	text: string,
	cwd: string,
	env: NodeJS.ProcessEnv,
	version: string,
	exit = 0,
) {
	assert(text.startsWith(`pnpm dlx @ryuugg/forge@${version} `), text);
	const result = await run("pnpm", text.split(" ").slice(1), {
		cwd,
		env,
		timeout: 30000,
	}).catch((error: unknown) => {
		assert(
			error instanceof Error &&
				"code" in error &&
				"stdout" in error &&
				typeof error.stdout === "string",
			String(error),
		);

		assert.equal(error.code, exit, error.message);
		return { stdout: error.stdout, code: error.code };
	});

	assert.equal("code" in result ? result.code : 0, exit, text);
	return text.endsWith("--json") ? JSON.parse(result.stdout) : result.stdout;
}

export async function verifyRecipes(
	page: Page,
	origin: string,
	version: string,
	root: string,
	env: NodeJS.ProcessEnv,
) {
	const url = `${origin}/recipes/`;
	async function scaffold(name: string) {
		await page.goto(`${url}#${name}`);
		const section = page.locator("main :target");
		const [json, create, layout, start] = await section
			.locator("pre code")
			.allTextContents();

		assert(json && create && layout && start);
		assert.equal(start, `cd ${name}\npnpm install\npnpm dev`);

		await section
			.getByRole("link", { name: "Customize in Stack Builder" })
			.click();

		await page.waitForURL(`${origin}/builder/?recipe=${name}`);
		await page.locator("#builder[data-ready=true]").waitFor();

		assert(await page.locator("#download").isEnabled());
		const exported = await page.locator("#export details pre").textContent();
		assert(exported);
		assert.deepEqual(JSON.parse(exported), JSON.parse(json));

		const cwd = await mkdtemp(join(root, "recipe-"));
		await writeFile(join(cwd, "forge.json"), json);
		assert.equal((await command(create, cwd, env, version)).status, "done");

		const project = join(cwd, name);
		for (const path of layout.split("\n")) await access(join(cwd, path));

		const manifest = JSON.parse(
			await readFile(join(project, ".forge/manifest.json"), "utf8"),
		);

		assert.equal(manifest.cliVersion, version);
		assert.equal(manifest.config.name, name);
		const readme = await readFile(join(project, "README.md"), "utf8");
		assert.match(readme, /`pnpm install`.*\n.*`pnpm dev`/);
		return project;
	}

	const studio = await scaffold("studio");
	const portal = await scaffold("portal");
	const pocket = await scaffold("pocket");
	await access(join(studio, "apps/web/app/api/trpc/[trpc]/route.ts"));
	assert.match(
		await readFile(join(portal, "apps/web/package.json"), "utf8"),
		/"@tanstack\/react-router"/,
	);

	const admin = JSON.parse(
		await readFile(join(portal, "apps/admin/package.json"), "utf8"),
	);

	assert(admin.dependencies.next && admin.dependencies["@portal/trpc"]);

	assert.match(
		await readFile(join(pocket, "apps/mobile/package.json"), "utf8"),
		/"nativewind"/,
	);

	for (const project of [portal, pocket]) {
		assert.match(
			await readFile(join(project, "apps/server/package.json"), "utf8"),
			/"hono"/,
		);

		await access(join(project, ".env"));
		await access(join(project, ".env.example"));
	}

	await page.goto(url);
	const commands = (id: string) =>
		page
			.locator(`#${id} pre code`)
			.filter({ hasText: /^pnpm dlx / })
			.allTextContents();

	async function step(id: string, index = 0) {
		const text = (await commands(id))[index];
		assert(text);
		const snippet = await page
			.locator(`#${id} pre code`)
			.filter({ hasText: /^\{/ })
			.nth(index)
			.innerText();

		const expected = JSON.parse(snippet);
		const before = await projectFiles(studio);
		const result = await command(text, studio, env, version);
		assert.equal(
			result.status,
			id === "starter" && index === 0 ? "preview" : "done",
		);

		const after = await projectFiles(studio);
		assert.deepEqual(
			{ written: result.written, removed: result.removed },
			expected,
			text,
		);

		assert.deepEqual(result.moved, []);

		const written = [...after].flatMap(([path, bytes]) =>
			path.startsWith(".forge/") || before.get(path)?.equals(bytes)
				? []
				: [path],
		);

		const removed = [...before.keys()].filter(
			(path) => !path.startsWith(".forge/") && !after.has(path),
		);

		assert.deepEqual(written.sort(), expected.written, text);
		assert.deepEqual(removed.sort(), expected.removed, text);
		if (text.includes("--dry-run")) assert.deepEqual(before, after);
	}

	await step("vitest");
	const home = join(studio, "apps/web/app/page.tsx");
	const custom = (await readFile(home, "utf8")).replace(
		">studio<",
		">Studio Calendar<",
	);

	assert.match(custom, />Studio Calendar</);
	await writeFile(home, custom);

	await step("starter");
	await step("starter", 1);
	await step("remove");
	assert.equal(await readFile(home, "utf8"), custom);

	const check = (await commands("remove"))[1];
	assert(check);
	assert.equal(check, `pnpm dlx @ryuugg/forge@${version} update --check`);
	await command(check, studio, env, version);

	const catalog = await readFile(join(studio, "pnpm-workspace.yaml"), "utf8");
	const biome = /"@biomejs\/biome": (\d+)\.(\d+)\./.exec(catalog);
	assert(biome);
	await upgrade(
		page,
		root,
		env,
		version,
		`${biome[1]}.${Number(biome[2]) + 1}.0`,
	);

	const [add, checkAgain, preview, update] = await commands("updates");
	assert(add && checkAgain && preview && update);
	const workflow = ".github/workflows/forge-update.yml";
	const added = await command(add, studio, env, version);
	assert(added.written.includes(workflow));
	assert.deepEqual(await readdir(join(studio, ".github/workflows")), [
		"forge-update.yml",
	]);

	const source = await readFile(join(studio, workflow), "utf8");
	assert.match(
		source,
		/frozen: \["install", "--frozen-lockfile", "--ignore-scripts"\]/,
	);

	assert.match(
		source,
		/verifyInstall\(needsRefresh\(paths\), manager, version\)/,
	);

	assert.match(source, /execFileSync\(command, frozen, \{ cwd: fresh/);
	assert.match(source, /Forge update needs attention/);
	assert.match(source, /workflow_dispatch:/);

	assert.equal(checkAgain, check);
	assert.equal(preview, `pnpm dlx @ryuugg/forge@${version} update --dry-run`);
	assert.equal(update, `pnpm dlx @ryuugg/forge@${version} update`);

	const practice = join(await fixture(page, root, "conflict"), "portal");
	await conflict(page, practice, env, version, [checkAgain, preview]);
	await command(update, practice, env, version);
	await command(checkAgain, practice, env, version);
}

async function conflict(
	page: Page,
	project: string,
	env: NodeJS.ProcessEnv,
	version: string,
	recovery: string[],
) {
	const file = join(project, "pnpm-workspace.yaml");
	const catalog = await readFile(file, "utf8");
	assert.match(catalog, /^ {2}vite: 7\.1\.0$/m);
	await writeFile(file, catalog.replace("vite: 7.1.0", "vite: 7.0.0"));

	const [update, excerpt, keep] = await page
		.locator("#conflict pre code")
		.allTextContents();

	assert(update && excerpt && keep);
	assert.equal(keep, `pnpm dlx @ryuugg/forge@${version} update --keep-user`);
	const before = await projectFiles(project);
	for (const text of recovery) {
		await command(text, project, env, version, 2);
		assert.deepEqual(await projectFiles(project), before);
	}

	const refused = await command(update, project, env, version, 2);
	assert.deepEqual(await projectFiles(project), before);
	assert.equal(refused.status, "refused");

	const expected = JSON.parse(excerpt);
	assert.equal(refused.status, expected.status);
	assert.equal(refused.conflicts.length, 1);

	const { forge, ...shown } = refused.conflicts[0];
	assert.match(forge, /^\d+\./);
	assert.deepEqual([shown], expected.conflicts);

	await command(keep, project, env, version);
	assert.match(await readFile(file, "utf8"), /^ {2}vite: 7\.0\.0$/m);
	await access(join(project, ".forge/declined/pnpm-workspace.yaml.diff"));
}

async function upgrade(
	page: Page,
	root: string,
	env: NodeJS.ProcessEnv,
	version: string,
	newer: string,
) {
	const cwd = await fixture(page, root, "upgrade");
	const project = join(cwd, "studio");
	const read = (path: string) => readFile(join(project, path), "utf8");
	const ci = ".github/workflows/ci.yml";
	assert.equal(
		JSON.parse(await read(".forge/manifest.json")).cliVersion,
		"0.1.1",
	);

	assert.doesNotMatch(await read(ci), /pnpm run test/);
	const catalog = "pnpm-workspace.yaml";
	const ahead = (await read(catalog)).replace(
		'"@biomejs/biome": 2.6.10',
		`"@biomejs/biome": ${newer}`,
	);

	await writeFile(join(project, catalog), ahead);
	const pkg = JSON.parse(await read("package.json"));
	assert(pkg.scripts.test);
	pkg.scripts.hello = "echo hello";
	await writeFile(
		join(project, "package.json"),
		`${JSON.stringify(pkg, null, 2)}\n`,
	);

	const [preview, update] = await page
		.locator("#upgrade pre code")
		.allTextContents();

	assert(preview && update);
	const before = await projectFiles(project);
	const plan = await command(preview, project, env, version);
	assert(plan.written.includes(ci));
	assert.deepEqual(await projectFiles(project), before);

	const applied = await command(update, project, env, version);
	assert.deepEqual(applied.written, plan.written);
	assert.match(await read(ci), /scripts\?\.test[\s\S]*pnpm run test/);
	assert.match(
		await read("tooling/github/setup/action.yml"),
		/pnpm install --frozen-lockfile/,
	);

	assert((await read(catalog)).includes(`"@biomejs/biome": ${newer}\n`));
	assert.equal(
		JSON.parse(await read("package.json")).scripts.hello,
		"echo hello",
	);
}
