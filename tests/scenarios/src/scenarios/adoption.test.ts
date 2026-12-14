import { mkdir, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
	pathExists,
	projectTree,
	readJson,
	readManifest,
	type ScenarioProject,
	tryRunForge,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const site = { path: "clients/site", framework: "nextjs" };
const api = { path: "services/api", framework: "hono" };
const mapping = { modules: [site, api] };

const init = ["init", "--config", "mapping.json"];
const name = "@sample/long-project-name";
const editors = [".vscode/extensions.json", ".vscode/settings.json"];

async function fixture({ projectRoot: root, workspaceRoot }: ScenarioProject) {
	await writeJson(join(root, "package.json"), {
		name,
		packageManager: "pnpm@10.0.0",
	});

	await writeFile(
		join(root, "pnpm-workspace.yaml"),
		"packages: ['clients/*', 'services/*', '!clients/other']\n",
	);

	await writeJson(join(root, "mapping.json"), mapping);
	await writeJson(join(root, "clients/site/package.json"), {
		name: "@sample/site",
		dependencies: { next: "16" },
	});

	await writeJson(join(root, "services/api/package.json"), {
		name: "@sample/api",
		dependencies: { hono: "4" },
	});

	await writeJson(join(root, "clients/other/package.json"), {
		name: "other",
		dependencies: { next: "16" },
	});

	await writeJson(join(root, "clients/other/forge.json"), { unrelated: true });
	await writeJson(join(root, "clients/site/src/app/page.json"), { home: true });
	await writeFile(join(root, "services/api/.hidden"), "user data");
	await writeJson(join(workspaceRoot, "outside/package.json"), {
		name: "outside",
		dependencies: { next: "16" },
	});

	async function run(args: string[], problem?: RegExp) {
		const before = await projectTree(workspaceRoot);
		const result = await tryRunForge(root, [...args, "--json"], {
			workspaceRoot,
		});

		const output = JSON.parse(result.stdout);
		expect(output).toMatchObject({ forgeResultVersion: 1, command: args[0] });

		if (problem) {
			expect(result.exitCode, result.stderr).not.toBe(0);
			expect(output.message).toMatch(problem);
		} else expect(result.exitCode, result.stderr).toBe(0);

		if (problem || args.includes("--check") || args.includes("--dry-run"))
			expect(await projectTree(workspaceRoot)).toEqual(before);

		return output;
	}

	return run;
}

it("adopts only explicit packages and limits lifecycle writes to selected root tooling", async () => {
	await withScenarioWorkspace("adoption", async (workspace) => {
		const { projectRoot: root, workspaceRoot } = workspace;
		const run = await fixture(workspace);
		const original = await projectTree(workspaceRoot);
		const state = [".forge/lock.json", ".forge/manifest.json"];
		expect(await run([...init, "--dry-run"])).toMatchObject({
			status: "preview",
			written: state,
			removed: [],
			moved: [],
		});

		expect(await run(init)).toMatchObject({
			status: "done",
			written: state,
			removed: [],
			moved: [],
		});

		expect((await readManifest(root)).adoption).toEqual({
			name,
			modules: [
				{ ...site, id: "@sample/site" },
				{ ...api, id: "@sample/api" },
			],
		});

		const adopted = await projectTree(workspaceRoot);
		expect(await run([...init, "--dry-run"])).toMatchObject({
			status: "preview",
			written: [],
		});

		await unchanged();
		expect(
			Object.keys(adopted)
				.filter((p) => !(p in original) && adopted[p] !== "directory")
				.sort(),
		).toEqual(state.map((p) => `project/${p}`));

		expect(await run(init)).toMatchObject({
			written: [],
			removed: [],
			moved: [],
		});

		expect(await projectTree(workspaceRoot)).toEqual(adopted);

		async function unchanged(allowed: string[] = []) {
			const tree = await projectTree(workspaceRoot);
			expect(
				Object.fromEntries(
					Object.entries(tree).filter(
						([path]) =>
							!/^project\/\.forge(\/|$)/.test(path) && !allowed.includes(path),
					),
				),
			).toEqual(original);
		}

		await run(["update", "--check"]);
		await run(["update", "--keep-user"]);
		await unchanged();

		expect(await run(["add", "vscode"])).toMatchObject({ written: editors });
		await unchanged(["project/.vscode", ...editors.map((p) => `project/${p}`)]);
		await run(["update", "--check"]);

		expect(await run(["remove", "vscode"])).toMatchObject({ removed: editors });
		await unchanged();
	});
});

it("rejects unsafe mappings and conflicting state without changing any files", async () => {
	await withScenarioWorkspace("adoption-invalid", async (workspace) => {
		const root = workspace.projectRoot;
		const run = await fixture(workspace);
		await run(["init"], /--config/);

		await symlink(
			join(workspace.workspaceRoot, "outside"),
			join(root, ".forge"),
		);

		await run(init, /symlink/);
		await run(["update"], /symlink/);
		await unlink(join(root, ".forge"));

		await symlink(
			join(workspace.workspaceRoot, "outside"),
			join(root, "clients/link"),
		);

		await writeJson(join(root, "clients/copy/package.json"), {
			name: "@sample/site",
			dependencies: { next: "16" },
		});

		for (const [modules, problem] of [
			[[], /modules/],
			[[site, site], /duplicated/],
			[[site, { ...site, path: "clients/copy" }], /package name/],
			[[site, { ...site, path: "clients/site/src" }], /nested/],
			[[{ ...site, path: "clients/missing" }], /missing/],
			[[{ ...site, path: "clients/other" }], /pnpm-workspace/],
			[[{ ...site, path: "clients/link" }], /symlink/],
			[[{ ...site, framework: "hono" }], /hono/],
			...[".", "../outside", "/clients/site", "C:\\clients\\site"].map(
				(path) =>
					[[{ ...site, path }], /relative/] satisfies [(typeof site)[], RegExp],
			),
		] satisfies Array<[(typeof site)[], RegExp]>) {
			await writeJson(join(root, "mapping.json"), { modules });
			await run(init, problem);
		}

		await writeJson(join(root, "mapping.json"), mapping);
		await writeJson(join(root, "package.json"), {
			name,
			packageManager: "yarn@4.0.0",
		});

		await run(init, /pnpm/);
		await writeJson(join(root, "package.json"), { name });
		await writeJson(join(root, ".forge/lock.json"), {
			schemaVersion: 2,
			artifacts: {},
		});

		await run(init, /already has Forge state/);
	});
});

it("keeps module targets and existing editor files outside Forge ownership", async () => {
	await withScenarioWorkspace("adoption-ownership", async (workspace) => {
		const root = workspace.projectRoot;
		const run = await fixture(workspace);
		await run(init);

		await run(["add", "vitest"], /vitest/);
		await run(["add", "nextjs", "--name", "admin"], /nextjs/);

		await writeJson(join(root, "mapping.json"), { modules: [site] });
		await run(init, /different adoption mapping/);

		await symlink(join(root, "clients/site"), join(root, ".vscode"));
		await run(["add", "vscode", "--accept-forge"], /symlink/);
		await unlink(join(root, ".vscode"));

		await mkdir(join(root, ".vscode"));
		await writeJson(join(root, ".vscode/settings.json"), {});

		for (const flag of ["--dry-run", "--keep-user", "--accept-forge"])
			await run(["add", "vscode", flag], /settings.json/);

		const path = join(root, ".forge/manifest.json");
		const manifest = await readJson<Record<string, unknown>>(path);
		await writeJson(path, {
			...manifest,
			adoption: { name, modules: [{ ...site, id: "@sample/site" }] },
		});

		await run(["update", "--accept-forge"], /mapping/);
		await writeJson(path, manifest);
		await writeJson(join(root, "services/api/package.json"), {
			name: "renamed",
			dependencies: { hono: "4" },
		});

		await run(
			["update", "--accept-forge"],
			/services\/api\/package.json.*@sample\/api/,
		);
	});
});

it("retries interrupted adoption and editor changes without losing user edits", async () => {
	await withScenarioWorkspace("adoption-retry", async (workspace) => {
		const { projectRoot: root, workspaceRoot } = workspace;
		const run = await fixture(workspace);
		await writeJson(join(root, "package.json"), { private: true });
		const hook = join(workspaceRoot, "interrupt.cjs");
		await writeFile(
			hook,
			`
const fs = require("node:fs");
const rename = fs.rename;
fs.rename = (from, to, callback) => {
	const target = to.split(require("node:path").sep).join("/");
	if (process.env.STOP_AT_JOURNAL && target.endsWith("/.forge/state.json"))
		return rename(from, to, (error) => error ? callback(error) : process.exit(83));

	if (!process.env.STOP_AT_JOURNAL && target.endsWith("/.forge/manifest.json")) process.exit(83);
	return rename(from, to, callback);
};
require("node:module").syncBuiltinESMExports();
`,
		);

		async function interrupt(args: string[], afterJournal = false) {
			const stopped = await tryRunForge(root, [...args, "--json"], {
				workspaceRoot,
				env: {
					NODE_OPTIONS: `--require="${hook}"`,
					STOP_AT_JOURNAL: afterJournal ? "1" : "",
				},
			});

			expect(stopped.exitCode, stopped.stderr).toBe(83);
		}

		const journal = join(root, ".forge/state.json");
		await interrupt(init, true);
		expect(await pathExists(journal)).toBe(true);

		await writeJson(join(root, "mapping.json"), { modules: [site] });
		await run(init, /interrupted|stopped/);

		await writeJson(join(root, "mapping.json"), mapping);
		await run(init);
		expect(await pathExists(journal)).toBe(false);

		const add = ["add", "vscode"];
		await interrupt(add);

		const original = await readJson<{
			publication: { staging: string; writes: unknown[] };
		}>(journal);

		const path = "clients/site/new.txt";
		const staged = `${original.publication.staging}/files/${path}`;
		for (const change of [
			{
				writes: [
					...original.publication.writes,
					{ path, staged, after: "unknown" },
				],
			},
			{ removals: [{ path }] },
			{ moves: [{ from: site.path, to: path }] },
			{ staging: site.path },
			{ declined: site.path },
			{ bases: [{ hash: "../site", staged }] },
		]) {
			await writeJson(journal, {
				...original,
				publication: { ...original.publication, ...change },
			});

			await run(add, /stopped/);
		}

		await writeJson(journal, original);
		await run(add);

		const settings = join(root, ".vscode/settings.json");
		const custom = { "editor.tabSize": 8 };
		await writeJson(settings, custom);

		const before = await projectTree(workspaceRoot);
		expect(await run(add)).toMatchObject({
			message: /already installed/,
			written: [],
		});

		expect(await projectTree(workspaceRoot)).toEqual(before);

		const update = ["update", "--keep-user"];
		await interrupt(update);
		await run(update);
		expect(await readJson(settings)).toEqual(custom);

		const remove = ["remove", "vscode", "--accept-forge"];
		await interrupt(remove, true);
		expect(await pathExists(journal)).toBe(true);

		for (const file of editors)
			expect(await pathExists(join(root, file))).toBe(true);

		expect(await run(remove)).toMatchObject({ removed: editors });
		expect(await pathExists(journal)).toBe(false);

		for (const file of editors)
			expect(await pathExists(join(root, file))).toBe(false);

		await run(["update", "--check"]);

		const after = await projectTree(workspaceRoot);
		expect(await run(remove)).toMatchObject({
			message: /isn't installed/,
			removed: [],
		});

		expect(await projectTree(workspaceRoot)).toEqual(after);
	});
});
