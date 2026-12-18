import { createHash } from "node:crypto";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
	projectTree,
	readJson,
	type ScenarioProject,
	seedProject,
	tryRunForge,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const name = "@acme/guide";
const descriptor = {
	schemaVersion: 1,
	name,
	version: "1.0.0",
	files: { "guide.md": "Hello" },
};

const raw = JSON.stringify(descriptor);
const digest = (content: string) =>
	createHash("sha256").update(content).digest("hex");

const sha256 = digest(raw);
const output = "tooling/addons/acme/guide/guide.md";
const add = ["add", "--from", "./addon.json"];
const install = [...add, "--sha256", sha256];
const remove = ["remove", name];

async function fixture(workspace: ScenarioProject) {
	const { projectRoot: root, workspaceRoot } = workspace;
	await seedProject(workspace, { web: "nextjs", packageManager: "pnpm" });
	await writeFile(join(root, "addon.json"), raw);
	await writeFile(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
	await writeFile(join(workspaceRoot, ".sentinel"), "outside");

	return async (args: string[], mode: "write" | "read" | "reject" = "read") => {
		const before = await projectTree(workspaceRoot);
		const result = await tryRunForge(root, [...args, "--json"], {
			workspaceRoot,
			env: { COREPACK_ENABLE_NETWORK: "0", npm_config_offline: "true" },
		});

		const after = await projectTree(workspaceRoot);
		if (mode !== "write") expect(after, args.join(" ")).toEqual(before);
		else
			for (const path of Object.keys(before))
				if (
					path.endsWith("/package.json") ||
					path.endsWith("/pnpm-lock.yaml") ||
					path === ".sentinel"
				)
					expect(after[path], path).toBe(before[path]);

		if (mode === "reject") expect(result.exitCode, args.join(" ")).not.toBe(0);
		else expect(result.exitCode, result.stdout + result.stderr).toBe(0);

		return result.stdout ? JSON.parse(result.stdout) : undefined;
	};
}

it("confirms the previewed bytes and keeps local ownership through offline updates", async () => {
	await withScenarioWorkspace("local-addon", async (workspace) => {
		const run = await fixture(workspace);
		const root = workspace.projectRoot;
		const list = await run(["list"]);
		const hono = await run(["info", "hono"]);
		const details = {
			name,
			version: "1.0.0",
			origin: "local",
			sha256,
			outputs: [output],
		};

		expect(await run([...add, "--dry-run"])).toMatchObject({
			status: "preview",
			written: [output],
			addon: details,
		});

		await run(add, "reject");
		await run([...add, "--yes"], "reject");
		await run([...add, "--sha256", "0".repeat(64)], "reject");
		expect(await run(install, "write")).toMatchObject({
			status: "done",
			written: [output],
		});

		expect(await run(install)).toMatchObject({ written: [] });

		const cache = join(root, ".forge/addons", `${sha256}.json`);
		expect(await readFile(cache, "utf8")).toBe(raw);
		expect(await readFile(join(root, output), "utf8")).toBe("Hello");

		await rm(join(root, "addon.json"));
		await run(["update", "--only", name], "reject");
		await run(["update", "--check"]);
		await run(["update"], "write");

		await run(["detach", output], "reject");

		const imported = {
			path: output,
			contributors: [name],
			targets: ["project"],
			policy: "managed",
			status: "unchanged",
		};

		expect((await run(["inspect"])).files).toContainEqual(imported);
		expect((await run(["inspect", output])).files).toEqual([imported]);

		const entry = (await run(["info", name])).entry;
		expect(entry).toMatchObject({ id: name, ...details });
		expect(await run(["list"])).toEqual({
			...list,
			entries: [...list.entries, entry],
		});

		expect(await run(["info", "hono"])).toEqual(hono);

		await writeFile(cache, `${raw} `);
		expect((await run(["doctor"], "reject")).findings).toContainEqual(
			expect.objectContaining({
				code: "invalid-lock",
				path: `.forge/addons/${sha256}.json`,
			}),
		);

		await run(["update", "--check"], "reject");
		await run(remove, "reject");
		await run(["info", name], "reject");

		expect(await run(["list"])).toEqual(list);
		expect(await run(["info", "hono"])).toEqual(hono);
		await writeFile(cache, raw);

		const path = join(root, output);
		await writeFile(path, "\uFEFFHello");
		await run(remove, "reject");
		await run([...remove, "--accept-forge"], "reject");

		await writeFile(path, "Hello");
		await writeFile(join(root, output, "../mine.txt"), "mine");
		expect(await run([...remove, "--dry-run"])).toMatchObject({
			removed: [output],
		});

		expect(await run(remove, "write")).toMatchObject({ removed: [output] });
		expect(await readFile(join(root, output, "../mine.txt"), "utf8")).toBe(
			"mine",
		);

		expect((await projectTree(root))[output]).toBeUndefined();
		expect(await run(["list"])).toEqual(list);
	});
}, 240_000);

it("requires replacement consent and checks every previous output before a write", async () => {
	await withScenarioWorkspace("replace-addon", async (workspace) => {
		const run = await fixture(workspace);
		const root = workspace.projectRoot;
		await run(install, "write");

		const replacement = JSON.stringify(
			{ ...descriptor, version: "2.0.0", files: { "new.txt": "new" } },
			null,
			2,
		);

		await writeFile(join(root, "addon.json"), replacement);
		const confirmed = [...add, "--sha256", digest(replacement)];
		await run(confirmed, "reject");
		await run([...install, "--replace"], "reject");
		await run([...add, "--replace"], "reject");

		await writeFile(join(root, output), "my edits");
		await run([...confirmed, "--replace"], "reject");
		await writeFile(join(root, output), "Hello");
		expect(await run([...confirmed, "--replace"], "write")).toMatchObject({
			removed: [output],
			written: ["tooling/addons/acme/guide/new.txt"],
		});

		await run(["update", "--check"]);
		await run(remove, "write");
	});
}, 240_000);

it("refuses unsafe descriptors, symlinks, conflicting owners and executable registries", async () => {
	await withScenarioWorkspace("refuse-addon", async (workspace) => {
		const run = await fixture(workspace);
		const root = workspace.projectRoot;
		const source = join(root, "addon.json");
		await run(["add", name], "reject");
		await run(["add", "vscode", ...install.slice(1)], "reject");

		for (const fields of [
			{ schemaVersion: 2 },
			{ scripts: { install: "exit 1" } },
			{ files: { "../x.md": "x" } },
			{ files: { "package.json": "{}" } },
		]) {
			const bad = JSON.stringify({ ...descriptor, ...fields });
			await writeFile(source, bad);
			await run([...add, "--sha256", digest(bad)], "reject");
		}

		await writeFile(source, raw);
		await symlink(source, join(root, "link.json"));
		await run(["add", "--from", "link.json", "--sha256", sha256], "reject");

		const outside = join(workspace.workspaceRoot, "outside");
		await mkdir(outside);
		await writeFile(join(outside, "addon.json"), raw);
		await symlink(outside, join(root, "linked-directory"));
		await run(
			["add", "--from", "linked-directory/addon.json", "--sha256", sha256],
			"reject",
		);

		await mkdir(join(root, "tooling"), { recursive: true });
		const directory = join(root, "tooling/addons");
		await symlink(outside, directory);
		await run(install, "reject");
		await rm(directory);

		await mkdir(join(root, "tooling/addons/acme/guide"), { recursive: true });
		await symlink("missing", join(root, output));
		await run(install, "reject");
		await rm(join(root, output));

		await writeFile(join(root, output), "Hello");
		await run(install, "reject");
		await rm(join(root, output));

		const lockPath = join(root, ".forge/lock.json");
		const lock = await readJson<{ artifacts: Record<string, unknown> }>(
			lockPath,
		);

		await writeJson(lockPath, {
			...lock,
			artifacts: {
				...lock.artifacts,
				[`project:file:${output}`]: {
					definitionIds: ["vscode"],
					hash: digest("Hello"),
				},
			},
		});

		await run(install, "reject");
		await writeJson(lockPath, lock);

		const manifestPath = join(root, ".forge/manifest.json");
		const manifest = await readJson<Record<string, unknown>>(manifestPath);
		await writeJson(manifestPath, {
			...manifest,
			registries: ["@acme/legacy"],
		});

		await run(install, "reject");
	});
}, 240_000);

it("resumes only the confirmed import and refuses a changed journal or linked output", async () => {
	await withScenarioWorkspace("resume-addon", async (workspace) => {
		const run = await fixture(workspace);
		const { projectRoot: root, workspaceRoot } = workspace;
		const hook = join(workspaceRoot, "interrupt.cjs");
		await writeFile(
			hook,
			`
const fs = require("node:fs");
const rename = fs.rename;
fs.rename = (from, to, callback) => {
	if (to.endsWith("state.json"))
		return rename(from, to, (error) => error ? callback(error) : process.exit(83));

	return rename(from, to, callback);
};
require("node:module").syncBuiltinESMExports();
`,
		);

		const stopped = await tryRunForge(root, install, {
			workspaceRoot,
			env: { NODE_OPTIONS: `--require="${hook}"` },
		});

		expect(stopped.exitCode, stopped.stderr).toBe(83);

		const path = join(root, ".forge/state.json");
		const journal = await readJson<{
			manifest: { schemaVersion: number };
			publication: { staging: string };
		}>(path);

		expect(journal.manifest.schemaVersion).toBe(4);
		await run([...add, "--sha256", "0".repeat(64)], "reject");
		expect((await run(add, "reject")).message).toContain(`--sha256 ${sha256}`);

		await writeJson(path, {
			...journal,
			publication: {
				...journal.publication,
				removals: [{ path: "addon.json", hash: sha256 }],
			},
		});

		await run(install, "reject");
		await writeJson(path, journal);

		const stagedManifest = join(
			root,
			journal.publication.staging,
			"state/manifest.json",
		);

		const staged = await readFile(stagedManifest);
		await writeFile(stagedManifest, "{}");
		await run(install, "reject");
		await writeFile(stagedManifest, staged);

		await mkdir(join(root, "tooling"), { recursive: true });
		const outside = join(workspaceRoot, "outside");
		await mkdir(outside);

		await symlink(outside, join(root, "tooling/addons"));
		await run(install, "reject");
		await rm(join(root, "tooling/addons"));

		expect(await run(install, "write")).toMatchObject({
			addon: { name, sha256 },
			written: [output],
		});

		expect(await readFile(join(root, output), "utf8")).toBe("Hello");
		await run(["update", "--check"]);

		const interrupted = await tryRunForge(root, remove, {
			workspaceRoot,
			env: { NODE_OPTIONS: `--require="${hook}"` },
		});

		expect(interrupted.exitCode).toBe(83);
		const removal = await readJson<{
			publication: { removals: { path: string }[] };
		}>(path);

		await writeJson(path, {
			...removal,
			publication: {
				...removal.publication,
				removals: removal.publication.removals.filter(
					(item) => item.path !== output,
				),
			},
		});

		await run(remove, "reject");

		await writeJson(path, removal);
		expect(await run(remove, "write")).toMatchObject({
			removed: [output],
			addon: { name, sha256 },
		});

		expect((await projectTree(root)).tooling).toBe("directory");
	});
}, 240_000);
