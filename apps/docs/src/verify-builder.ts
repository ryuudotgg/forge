import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, type Page } from "playwright-core";
import { equalProjects } from "../../../tests/scenarios/src/byte-identity.ts";
import { listen } from "./registry.ts";
import { staticServer } from "./server.ts";
import { verifyRecipes } from "./verify-recipes.ts";

const run = promisify(execFile);
const switches = ["--no-git", "--no-install", "--json"];

async function together(...tasks: Promise<unknown>[]) {
	const results = await Promise.allSettled(tasks);
	for (const result of results)
		if (result.status === "rejected") throw result.reason;
}

export async function verifyBuilder(
	version: string,
	root: string,
	env: NodeJS.ProcessEnv,
	output = "dist",
) {
	await using server = staticServer(output);
	const origin = await listen(server);
	const browser = await chromium.launch();
	try {
		const builder = await browser.newPage();
		const recipes = await browser.newPage();
		builder.setDefaultTimeout(5000);
		recipes.setDefaultTimeout(5000);

		await builder.goto(`${origin}/builder/`);
		await together(
			exercise(builder, version, root, env),
			verifyRecipes(recipes, origin, version, root, env),
		);
	} finally {
		await browser.close();
	}
}

async function exercise(
	page: Page,
	version: string,
	root: string,
	env: NodeJS.ProcessEnv,
) {
	const checks: Array<() => Promise<void>> = [];
	const prefix = `pnpm dlx @ryuugg/forge@${version} create`;
	const field = (key: string) => page.locator(`#builder [name="${key}"]`);
	const command = page.locator("#export pre code");

	const download = page.getByRole("button", { name: "Download forge.json" });
	const copy = page.locator("#export .terminal button");
	const reset = page.getByRole("button", { name: "Reset to defaults" });

	const defaults = await command.textContent();
	assert(defaults?.startsWith(`${prefix} --yes`));

	function enqueue(
		values: Record<string, unknown>,
		check: () => Promise<void>,
	) {
		checks.push(async () => {
			try {
				await check();
			} catch (cause) {
				throw new Error(`Builder Check Failed: ${JSON.stringify(values)}`, {
					cause,
				});
			}
		});
	}

	async function blocked(key: string) {
		assert(await copy.isDisabled());
		assert(await download.isDisabled());
		assert.equal(await command.textContent(), "");
		assert(
			await page
				.locator(
					`:is([name="${key}"],[name="${key}-group"])[aria-invalid=true]`,
				)
				.count(),
		);

		assert(await page.locator("#issue").innerText());
	}

	async function compare(
		expected: Record<string, unknown>,
		path: string,
		file = false,
	) {
		const text = await command.innerText();
		assert(text.startsWith(`${prefix} `), text);
		assert.equal(text === `${prefix} --config forge.json`, file, text);
		assert.equal(await page.locator("#save").isVisible(), file);

		const dir = await mkdtemp(join(root, "stack-"));
		const left = join(dir, "config");
		const right = join(dir, "command");
		await mkdir(left);
		await mkdir(right);

		const pending = page.waitForEvent("download");
		await download.click();
		const result = await pending;
		assert.equal(result.suggestedFilename(), "forge.json");

		const config = join(left, "forge.json");
		await result.saveAs(config);
		const bytes = await readFile(config);
		assert.deepEqual(JSON.parse(bytes.toString()), {
			packageManager: "pnpm",
			...expected,
		});

		if (file) await writeFile(join(right, "forge.json"), bytes);

		enqueue(expected, async () => {
			await together(
				run(
					process.execPath,
					[
						join(root, "package/dist/index.mjs"),
						"create",
						"--config",
						"forge.json",
						...switches,
					],
					{ cwd: left, env, timeout: 30000 },
				),
				run("sh", ["-c", `${text} ${switches.join(" ")}`], {
					cwd: right,
					env,
					timeout: 30000,
				}),
			);

			const manifest = JSON.parse(
				await readFile(join(right, path, ".forge/manifest.json"), "utf8"),
			);

			assert.equal(manifest.config.name, expected.name);
			assert.equal(manifest.cliVersion, version);
			await equalProjects(join(left, path), join(right, path));
		});
	}

	await field("name").focus();
	await page.keyboard.press("ControlOrMeta+a");
	const quoted = 'Ada\'s "app" $(echo changed) & $HOME';
	await page.keyboard.type(quoted);
	await page.keyboard.press("Tab");
	assert(
		await field("packageManager").evaluate((node) =>
			node.matches(":focus-visible"),
		),
	);

	const minimal = {
		backend: "none",
		rpc: "none",
		database: "none",
		orm: "none",
		authentication: "none",
		style: "none",
		linter: "none",
		emailProvider: "none",
	};

	for (const key of Object.keys(minimal)) await field(key).selectOption("none");
	await compare(
		{ name: quoted, web: "nextjs", ...minimal },
		"adas-app-echo-changed-home",
	);

	await reset.click();
	assert.equal(await command.textContent(), defaults);

	await page.locator('[data-default="addons"]').press("Space");
	await page.getByLabel("Local Services", { exact: true }).check();
	await blocked("addons");

	await page.getByLabel("Redis Cache", { exact: true }).check();
	await blocked("addons");
	await field("backend").selectOption("hono");
	await compare(
		{
			name: "my-app",
			web: "nextjs",
			backend: "hono",
			addons: ["local-services", "redis-cache"],
		},
		"my-app",
		true,
	);

	await reset.click();
	await page.locator('[data-default="addons"]').press("Space");
	await page.getByLabel("Docker API", { exact: true }).check();
	await blocked("addons");

	await field("web").selectOption("tanstack-router");
	await field("backend").selectOption("hono");
	await field("rpc").selectOption("none");
	await field("database").selectOption("none");
	await compare(
		{
			name: "my-app",
			web: "tanstack-router",
			backend: "hono",
			rpc: "none",
			database: "none",
			addons: ["docker-api"],
		},
		"my-app",
		true,
	);

	await field("database").selectOption("postgresql");
	await field("databaseProvider").selectOption("none");
	await compare(
		{
			name: "my-app",
			web: "tanstack-router",
			backend: "hono",
			rpc: "none",
			database: "postgresql",
			databaseProvider: "none",
			addons: ["docker-api"],
		},
		"my-app",
		true,
	);

	await reset.click();
	await field("web").selectOption("tanstack-router");
	await field("backend").selectOption("hono");

	await page.getByRole("button", { name: "Add web app" }).press("Enter");
	await page.keyboard.type("admin");
	await field("client").press("Space");

	assert.match(await command.innerText(), /--web admin=nextjs\+client/);
	await compare(
		{
			name: "my-app",
			web: "tanstack-router",
			backend: "hono",
			webApps: [{ name: "admin", framework: "nextjs", client: true }],
		},
		"my-app",
	);

	await field("port").fill("3001");
	await blocked("port");
	await field("port").fill("4001");
	assert.equal(await command.innerText(), `${prefix} --config forge.json`);

	await field("appName").fill("dist");
	await blocked("appName");
	await field("appName").fill("web");
	await blocked("appName");

	await page.getByRole("button", { name: "Remove app" }).click();
	assert.deepEqual(
		JSON.parse((await page.locator("#export details pre").textContent()) ?? "")
			.webApps,
		[],
	);

	await reset.click();
	assert.equal(await command.textContent(), defaults);

	await field("nativeStyleFramework").selectOption("nativewind");
	await blocked("nativeStyleFramework");
	await page.getByLabel("Mobile", { exact: true }).press("Space");
	await page.getByLabel("Web", { exact: true }).press("Space");
	await compare(
		{ name: "my-app", mobile: "expo", nativeStyleFramework: "nativewind" },
		"my-app",
	);

	await reset.click();

	await page.locator('[data-default="addons"]').press("Space");
	await page.getByLabel("Vercel Web", { exact: true }).press("Space");
	await blocked("rpc");

	await field("rpc").selectOption("none");
	await blocked("addons");

	await field("database").selectOption("none");
	await compare(
		{
			name: "my-app",
			web: "nextjs",
			rpc: "none",
			database: "none",
			addons: ["vercel-web"],
		},
		"my-app",
		true,
	);

	await field("authentication").selectOption("workos");
	await blocked("addons");

	await reset.click();

	const literal = "Acme $(echo changed) 'example' & $HOME";
	await field("name").fill(literal);
	await field("slug").fill("safe-scope");

	await field("path").focus();
	await page.keyboard.type("projects/safe");
	await page.locator('[data-default="addons"]').press("Space");
	await page.locator("#empty-apps").press("Space");

	await compare(
		{
			name: literal,
			slug: "safe-scope",
			path: "projects/safe",
			web: "nextjs",
			addons: [],
			webApps: [],
		},
		"projects/safe",
		true,
	);

	for (const path of [
		"/outside",
		"../escape",
		"a/../../b",
		"C:\\outside",
		"..\\escape",
		"-option",
		".",
	]) {
		await field("path").fill(path);
		await blocked("path");
	}

	await reset.click();
	async function checkCreate(
		values: Record<string, unknown>,
		key?: string,
		reason?: RegExp,
	) {
		const cwd = await mkdtemp(join(root, "case-"));
		await writeFile(
			join(cwd, "forge.json"),
			JSON.stringify({ name: "my-app", web: "nextjs", ...values }),
		);

		if (key) await blocked(key);
		else {
			assert(await copy.isEnabled(), JSON.stringify(values));
			assert(await download.isEnabled());
		}

		enqueue(values, async () => {
			const result = run(
				process.execPath,
				[
					join(root, "package/dist/index.mjs"),
					"create",
					"--config",
					"forge.json",
					...switches,
				],
				{ cwd, env, timeout: 30000 },
			);

			if (reason) await assert.rejects(result, reason);
			else await result;
		});

		await reset.click();
	}

	async function stack(
		values: Record<string, string>,
		key?: string,
		reason?: RegExp,
	) {
		for (const [name, value] of Object.entries(values))
			await field(name).selectOption(value);

		await checkCreate(values, key, reason);
	}

	await field("name").fill("  ");
	await blocked("name");
	await reset.click();

	for (const slug of ["node_modules", "favicon.ico", "fs"]) {
		await field("slug").fill(slug);
		await checkCreate({ slug }, "slug", /reserved/);
	}

	await field("webName").fill("coverage");
	await checkCreate({ webName: "coverage" }, "webName", /coverage is reserved/);

	await page.locator("#add-app").click();
	await field("appName").fill("dist");
	await checkCreate(
		{ webApps: [{ name: "dist", framework: "nextjs" }] },
		"appName",
		/dist is reserved/,
	);

	await page.locator('[data-default="authMethods"]').press("Space");
	await page.locator('[name="authMethods"][value="passkey"]').press("Space");
	await checkCreate(
		{ authMethods: ["passkey"] },
		"authMethods",
		/Passkeys need another/,
	);

	for (const port of [3000, 3001, 3883]) {
		await field("backend").selectOption("hono");
		await page.locator("#add-app").click();
		await field("appName").fill("admin");
		await field("port").fill(String(port));

		await checkCreate(
			{
				backend: "hono",
				webApps: [{ name: "admin", framework: "nextjs", port }],
			},
			"port",
			new RegExp(`port ${port}\\b`),
		);
	}

	await stack({ backend: "elysia", web: "tanstack-router" });
	await stack(
		{ backend: "elysia", web: "react-router" },
		"backend",
		/Elysia does not support React Router/,
	);

	await stack({ backend: "none", orm: "drizzle" });
	await stack(
		{ backend: "none", databaseProvider: "neon" },
		"databaseProvider",
		/provider needs a database/,
	);

	await stack({ databaseProvider: "planetscale" });
	await stack({ database: "sqlite", databaseProvider: "turso" });
	await stack({ database: "postgresql", databaseProvider: "neon" });
	await stack(
		{ database: "mysql", databaseProvider: "neon" },
		"databaseProvider",
		/doesn't host/,
	);

	await stack(
		{ database: "sqlite", databaseProvider: "planetscale" },
		"databaseProvider",
		/doesn't host/,
	);

	await stack(
		{ database: "postgresql", databaseProvider: "turso" },
		"databaseProvider",
		/doesn't host/,
	);

	await stack(
		{ packageManager: "npm", catalogs: "scoped" },
		"catalogs",
		/pnpm Catalogs need pnpm/,
	);

	await stack({ database: "none", orm: "drizzle" }, "orm", /needs a database/);

	await stack(
		{ database: "none", authentication: "better-auth" },
		"authentication",
		/add an ORM/,
	);

	if (await field("authentication").locator('option[value="workos"]').count()) {
		const workos = {
			backend: "self",
			database: "none",
			orm: "none",
			rpc: "none",
			authentication: "workos",
		};

		for (const [key, value] of Object.entries(workos))
			await field(key).selectOption(value);

		await compare({ name: "my-app", web: "nextjs", ...workos }, "my-app");
		await page.locator('[data-default="authPlugins"]').press("Space");
		await checkCreate({ ...workos, authPlugins: [] });

		await stack({ authentication: "workos" }, "database", /WorkOS/i);
		await stack({ ...workos, rpc: "trpc" }, "rpc", /WorkOS/i);
		await stack({ ...workos, backend: "hono" }, "backend", /WorkOS/i);
		await stack(
			{ ...workos, web: "tanstack-start" },
			"authentication",
			/WorkOS/i,
		);
	}

	await stack(
		{ web: "tanstack-router", backend: "none", rpc: "trpc" },
		"rpc",
		/needs a backend/,
	);

	await stack(
		{ style: "none", uiLibrary: "radix" },
		"uiLibrary",
		/needs a styling framework/,
	);

	assert.equal(await page.locator("#issue").innerText(), "");
	assert.equal(await command.innerText(), defaults);
	await page.evaluate(() =>
		Object.defineProperty(navigator, "clipboard", { value: undefined }),
	);

	await copy.click();
	assert.equal(
		await page.evaluate(() => window.getSelection()?.toString()),
		defaults,
	);

	for (let i = 0; i < checks.length; i += 4)
		await together(...checks.slice(i, i + 4).map((check) => check()));
}
