import {
	appendFile,
	mkdir,
	readFile,
	rename,
	rmdir,
	symlink,
	unlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { Schema } from "effect";
import { expect, it } from "vitest";
import { parse } from "yaml";
import {
	addAddon,
	commitFixture,
	expectRun,
	pathExists,
	projectTree,
	readJson,
	readManifest,
	repoRoot,
	runCommand,
	type ScenarioProject,
	tryRunForge,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";
import { packPackage } from "../utils/packed";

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

	async function run(args: string[], problem?: RegExp, exitCode?: number) {
		const before = await projectTree(workspaceRoot);
		const result = await tryRunForge(root, [...args, "--json"], {
			workspaceRoot,
		});

		const output = JSON.parse(result.stdout);
		expect(output).toMatchObject({ forgeResultVersion: 1, command: args[0] });

		if (problem) {
			expect(result.exitCode, result.stderr).not.toBe(0);
			expect(output.message).toMatch(problem);
			if (exitCode !== undefined) expect(result.exitCode).toBe(exitCode);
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
		await run(
			["add", "--from", "mapping.json", "--dry-run"],
			/forge add vscode or forge add github-ci/,
		);

		await run(
			["add", "--from", "mapping.json", "--sha256", "0".repeat(64)],
			/forge add vscode or forge add github-ci/,
		);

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

		const beforeInspect = await projectTree(root);
		const files = editors.map((path) => ({
			path,
			contributors: ["vscode"],
			targets: ["project"],
			policy: "managed",
			status: "unchanged",
		}));

		await run(["detach", "clients/site/package.json"], /adopted/);
		await run(["detach", ".vscode/settings.json"], /adopted/);

		for (const paths of [[], [".vscode/settings.json"]]) {
			const inspected = await tryRunForge(
				root,
				["inspect", ...paths, "--json"],
				{ workspaceRoot },
			);

			expect(inspected.exitCode, inspected.stderr).toBe(0);
			expect(JSON.parse(inspected.stdout)).toEqual({
				forgeInspectVersion: 1,
				files: paths.length
					? files.filter((file) => file.path === paths[0])
					: files,
			});
		}

		expect(await projectTree(root)).toEqual(beforeInspect);
		await unchanged(["project/.vscode", ...editors.map((p) => `project/${p}`)]);
		await run(["update", "--check"]);

		expect(await run(["remove", "vscode"])).toMatchObject({ removed: editors });
		await unchanged();
	});
});

it("rechecks a mapped package after a case-only rename", async () => {
	await withScenarioWorkspace("adoption-case", async (workspace) => {
		const run = await fixture(workspace);
		await run(init);

		const original = join(workspace.projectRoot, site.path);
		await rename(original, join(workspace.projectRoot, "clients/SITE"));

		if (!(await pathExists(original)))
			await run(["update", "--check"], /missing/);
		else if (process.platform === "win32")
			await run(["update", "--check"], /capitalization/);
		else await run(["update", "--check"]);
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
		const result = await tryRunForge(root, ["doctor", "--json"], {
			workspaceRoot,
		});

		expect(result.exitCode, result.stderr).toBe(2);
		expect(JSON.parse(result.stdout).findings).toMatchObject([
			{
				code: "interrupted-run",
				action: expect.stringMatching(/rerun forge init/i),
			},
		]);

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

const workflow = ".github/workflows/ci.yml";
const setup = "tooling/github/setup/action.yml";
const addCi = ["add", "github-ci"];
const removeCi = ["remove", "github-ci"];

async function ciFixture(workspace: ScenarioProject) {
	const run = await fixture(workspace);
	const { projectRoot: root } = workspace;
	const { packageManager } = await readJson<{ packageManager: string }>(
		join(repoRoot, "package.json"),
	);

	async function scripts(commands: Record<string, string>) {
		await writeJson(join(root, "package.json"), {
			name,
			packageManager,
			scripts: commands,
		});
	}

	await scripts({
		check: "echo check >> ran",
		"check:ws": "echo workspace >> ran",
		build: "exit 1",
	});

	await writeFile(join(root, ".nvmrc"), process.versions.node);

	for (const [path, dependency] of [
		[site.path, "next"],
		[api.path, "hono"],
	] satisfies [string, string][]) {
		await writeJson(join(root, path, "package.json"), {
			name: `${dependency}-app`,
			dependencies: { [dependency]: `link:../../local/${dependency}` },
		});

		await writeJson(join(root, "local", dependency, "package.json"), {
			name: dependency,
		});
	}

	await appendFile(join(root, "pnpm-workspace.yaml"), "pmOnFail: ignore\n");
	await expectRun(workspace, "pnpm", [
		"install",
		"--lockfile-only",
		"--offline",
	]);

	await expectRun(workspace, "git", ["init", "-q"]);
	await commitFixture(workspace);
	await run(init);
	return { run, scripts };
}

it("limits CI to the workflow and setup action and removes them independently of VS Code", async () => {
	await withScenarioWorkspace("adopt-ci", async (workspace) => {
		const { run } = await ciFixture(workspace);
		const { projectRoot: root, workspaceRoot } = workspace;
		const original = await projectTree(workspaceRoot);

		const expected = { written: [workflow, setup], removed: [], moved: [] };
		expect(await run([...addCi, "--dry-run"])).toMatchObject(expected);
		expect(await run(addCi)).toMatchObject(expected);

		const after = await projectTree(workspaceRoot);
		const outside = (tree: Record<string, string>) =>
			Object.fromEntries(
				Object.entries(tree).filter(
					([path, hash]) =>
						hash !== "directory" && !path.startsWith("project/.forge/"),
				),
			);

		expect(outside(after)).toEqual({
			...outside(original),
			[`project/${workflow}`]: expect.any(String),
			[`project/${setup}`]: expect.any(String),
		});

		await run(["update", "--check"]);
		await run(["add", "vscode"]);
		await unlink(join(root, workflow));
		expect(await run(["update", "--only", "vscode"])).toMatchObject({
			written: [],
		});

		expect(await pathExists(join(root, workflow))).toBe(false);
		expect(await run(["update", "--only", "github-ci"])).toMatchObject({
			written: [workflow],
		});

		await run(["remove", "vscode"]);
		expect(await projectTree(workspaceRoot)).toEqual(after);
		expect(await run(removeCi)).toMatchObject({ removed: [workflow, setup] });
		expect(outside(await projectTree(workspaceRoot))).toEqual(
			outside(original),
		);

		await run(["update", "--check"]);

		const { tarballPath } = await packPackage("cli", workspaceRoot);
		await expectRun(workspace, "tar", [
			"-xzf",
			tarballPath,
			"-C",
			workspaceRoot,
		]);

		const pkg = join(workspaceRoot, "package");
		const template = join(pkg, "templates/tooling/github/ci.adopted.yml");
		const current = await readFile(template, "utf8");
		await writeFile(template, current.replace("name: CI", "name: Old CI"));
		await addAddon(root, "github-ci", { cliPath: join(pkg, "dist/index.mjs") });

		const path = join(root, workflow);
		const custom =
			(await readFile(path, "utf8")) +
			"      - name: Extra step\n        run: echo custom\n";

		expect(custom).toContain("name: Old CI");
		await writeFile(path, custom);
		await run(["update"]);
		expect(await readFile(path, "utf8")).toBe(
			custom.replace("name: Old CI", "name: CI"),
		);

		await run(["update", "--check"]);
		await run(removeCi, /\.github\/workflows\/ci\.yml/, 2);
	});
});

const Steps = Schema.Struct({
	steps: Schema.Array(
		Schema.Struct({
			run: Schema.optional(Schema.String),
			uses: Schema.optional(Schema.String),
			with: Schema.optional(Schema.Unknown),
		}),
	),
});

it("runs the current root checks once with a frozen install and fails on a broken script", async () => {
	await withScenarioWorkspace("adopt-ci-run", async (workspace) => {
		const { run, scripts } = await ciFixture(workspace);
		await run(addCi);
		const root = workspace.projectRoot;
		const action = Schema.decodeUnknownSync(Schema.Struct({ runs: Steps }))(
			parse(await readFile(join(root, setup), "utf8")),
		);

		const ci = Schema.decodeUnknownSync(
			Schema.Struct({ jobs: Schema.Struct({ check: Steps }) }),
		)(parse(await readFile(join(root, workflow), "utf8")));

		expect(ci.jobs.check.steps).toContainEqual({
			uses: expect.stringMatching(/^actions\/checkout@/),
			with: { "persist-credentials": false },
		});

		expect(ci.jobs.check.steps).toContainEqual({
			uses: "./tooling/github/setup",
		});

		expect(action.runs.steps).toContainEqual({
			run: "pnpm install --frozen-lockfile",
		});

		for (const step of action.runs.steps)
			if (step.run) await expectRun(workspace, "bash", ["-ec", step.run]);

		const commands = ci.jobs.check.steps
			.map((step) => step.run)
			.filter(Boolean)
			.join("\n");

		await expectRun(workspace, "bash", ["-ec", commands]);
		await scripts({
			typecheck: "echo typecheck >> ran",
			test: "echo test >> ran",
			check: " ",
		});

		await expectRun(workspace, "bash", ["-ec", commands]);
		expect(await readFile(join(root, "ran"), "utf8")).toBe(
			"check\nworkspace\ntypecheck\ntest\n",
		);

		await scripts({ test: "exit 9" });
		const execute = () => runCommand("bash", ["-ec", commands], { cwd: root });
		expect((await execute()).exitCode).not.toBe(0);
		await scripts({ build: "exit 0" });
		expect((await execute()).exitCode).not.toBe(0);
	});
});

it("refuses missing CI inputs, path collisions and redirected setup directories without writes", async () => {
	await withScenarioWorkspace("adopt-ci-invalid", async (workspace) => {
		const run = await fixture(workspace);
		const { projectRoot: root, workspaceRoot } = workspace;
		await run(init);
		const pkg = join(root, "package.json");
		for (const packageManager of [undefined, "pnpm@latest"]) {
			await writeJson(pkg, { name, packageManager });
			await run(addCi, /packageManager/);
		}

		const pinned = { name, packageManager: "pnpm@10.0.0" };
		await writeJson(pkg, pinned);
		await run(addCi, /\.nvmrc/);

		await writeFile(join(root, ".nvmrc"), "22.0.0");
		await run(addCi, /pnpm-lock.yaml/);

		await writeFile(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
		await writeJson(pkg, {
			...pinned,
			scripts: { build: "exit 0", test: " " },
		});

		await run(addCi, /check:ws/);

		await writeJson(pkg, { ...pinned, scripts: { test: "exit 0" } });
		await mkdir(join(root, ".GitHub"));

		if (await pathExists(join(root, ".github")))
			await run(addCi, /capitalization/);

		await rmdir(join(root, ".GitHub"));

		for (const path of [
			workflow,
			setup,
			".github/workflows/ci.yaml",
			"tooling/github/setup/action.yaml",
		]) {
			await writeJson(join(root, path), {});
			await run([...addCi, "--accept-forge"], new RegExp(path));
			await unlink(join(root, path));
		}

		const directory = join(root, "tooling/github/setup");
		await rmdir(directory);
		await symlink(join(workspaceRoot, "outside"), directory);
		await run(addCi, /symlink/);
		await unlink(directory);
		await writeJson(join(root, "tooling/github/package.json"), {
			name: "unmapped",
		});

		await run(addCi, /tooling\/github/);
		await unlink(join(root, "tooling/github/package.json"));

		await run(addCi);
		await writeJson(join(root, "tooling/github/package.json"), {
			name: "later",
		});

		await run(["update", "--check"]);
		await run(removeCi);
		expect(await readJson(join(root, "tooling/github/package.json"))).toEqual({
			name: "later",
		});

		await unlink(join(root, "tooling/github/package.json"));

		await run(addCi);
		const lockPath = join(root, ".forge/lock.json");
		const lock = await readJson<{ artifacts: Record<string, unknown> }>(
			lockPath,
		);

		lock.artifacts[`project:file:${workflow}`] = {
			definitionIds: ["vscode"],
			hash: "wrong",
		};

		await writeJson(lockPath, lock);
		await run(["update", "--accept-forge"], /lock.json/);
	});
});

it("diagnoses only recorded root tools after adoption", async () => {
	await withScenarioWorkspace("doctor-adopted", async (workspace) => {
		const { projectRoot: root, workspaceRoot } = workspace;
		const run = await fixture(workspace);
		await run(init);
		await run(["add", "vscode"]);

		await writeFile(join(root, "clients/site/package.json"), "{");
		await writeJson(join(root, "package.json"), { engines: { node: "<10" } });

		const doctor = async () => {
			const before = await projectTree(root);
			const result = await tryRunForge(root, ["doctor", "--json"], {
				workspaceRoot,
			});

			expect(await projectTree(root)).toEqual(before);
			return JSON.parse(result.stdout).findings;
		};

		expect(await doctor()).toEqual([]);
		await unlink(join(root, ".vscode/settings.json"));
		expect(await doctor()).toMatchObject([
			{ path: ".vscode/settings.json", severity: "error" },
		]);
	});
});
