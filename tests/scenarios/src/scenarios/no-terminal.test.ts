import { execFile } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
	createProject,
	pathExists,
	readJson,
	readManifest,
	type ScenarioProject,
	tryRunForge,
	withExplicitNones,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const exec = promisify(execFile);

const acme = {
	platforms: ["web"],
	web: "nextjs",
	style: "tailwind",
	addons: ["vitest"],
};

const canonicalForX = {
	name: "x",
	web: "nextjs",
	platforms: ["web"],
	slug: "x",
	runtime: "Node.js",
	packageManager: "pnpm",
	catalogs: "flat",
	linter: "biome",
	backend: "self",
	rpc: "trpc",
	database: "mysql",
	orm: "drizzle",
	databaseProvider: "planetscale",
	authentication: "better-auth",
	style: "tailwind",
	uiLibrary: "base-ui",
	addons: ["commitlint", "github-ci", "lefthook", "vscode"],
	emailProvider: "resend",
};

interface ResultEnvelope {
	readonly forgeResultVersion: number;
	readonly command: string;
	readonly status: string;
	readonly written: ReadonlyArray<string>;
	readonly removed: ReadonlyArray<string>;
	readonly moved: ReadonlyArray<unknown>;
	readonly conflicts: ReadonlyArray<{
		readonly path: string;
		readonly key: string;
	}>;
	readonly next: string | null;
	readonly message: string | null;
}

function parseEnvelope(stdout: string): ResultEnvelope {
	const parsed: ResultEnvelope = JSON.parse(stdout);
	expect(stdout.trim().split("\n")).toHaveLength(1);
	expect(parsed.forgeResultVersion).toBe(1);
	return parsed;
}

async function shimBin(
	workspace: ScenarioProject,
	name: string,
	lines: ReadonlyArray<string>,
) {
	const bin = join(workspace.workspaceRoot, "bin");
	await mkdir(bin, { recursive: true });
	await writeFile(join(bin, name), ["#!/bin/sh", ...lines].join("\n"));
	await chmod(join(bin, name), 0o755);
	return { PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` };
}

async function createWithShim(
	workspace: ScenarioProject,
	env: NodeJS.ProcessEnv,
	skip: "--no-install" | "--no-git",
) {
	const configPath = join(workspace.workspaceRoot, "forge.config.json");
	await writeJson(
		configPath,
		withExplicitNones({
			...acme,
			name: "acme",
			path: "./project-shimmed",
			runtime: "Node.js",
			slug: "acme",
		}),
	);

	return await tryRunForge(
		workspace.workspaceRoot,
		["create", "--config", configPath, skip],
		{ env, workspaceRoot: workspace.workspaceRoot },
	);
}

describe("without a terminal", () => {
	it("names the missing input instead of prompting", async () => {
		await withScenarioWorkspace("no-terminal-missing", async (workspace) => {
			for (const env of [{}, { CI: "" }]) {
				const created = await tryRunForge(workspace.workspaceRoot, [], {
					env,
					workspaceRoot: workspace.workspaceRoot,
				});

				const createOutput = created.stdout + created.stderr;
				expect(created.exitCode, createOutput).toBe(1);
				expect(createOutput).toContain("so pass --name.");
				expect(createOutput).not.toContain("Warning");
			}

			await createProject(workspace, acme);

			for (const [command, sentence] of [
				["add", "Pass the addon you want to add, like forge add tailwind."],
				["remove", "Pass the addon you want to remove, like forge remove "],
			] as const) {
				const result = await tryRunForge(workspace.projectRoot, [command], {
					workspaceRoot: workspace.workspaceRoot,
				});

				const output = result.stdout + result.stderr;
				expect(result.exitCode, output).toBe(1);
				expect(output).toContain(sentence);
				expect(output).not.toContain("Warning");
			}
		});
	}, 120_000);

	it("creates from flags with --yes, taking the canonical default", async () => {
		await withScenarioWorkspace("no-terminal-yes", async (workspace) => {
			const result = await tryRunForge(
				workspace.workspaceRoot,
				["--name", "x", "--web", "nextjs", "--yes", "--no-install", "--no-git"],
				{ workspaceRoot: workspace.workspaceRoot },
			);

			expect(result.exitCode, result.stdout + result.stderr).toBe(0);
			const manifest = await readManifest(join(workspace.workspaceRoot, "x"));
			expect(manifest.config).toEqual(canonicalForX);
		});
	}, 120_000);

	it("keeps config platforms beside flag platforms with --yes", async () => {
		await withScenarioWorkspace("no-terminal-mixed", async (workspace) => {
			const configPath = join(workspace.workspaceRoot, "mixed.json");
			await writeJson(configPath, { name: "mixed", web: "nextjs" });

			const result = await tryRunForge(
				workspace.workspaceRoot,
				[
					"create",
					"--config",
					configPath,
					"--mobile",
					"expo",
					"--yes",
					"--no-install",
					"--no-git",
				],
				{ workspaceRoot: workspace.workspaceRoot },
			);

			expect(result.exitCode, result.stdout + result.stderr).toBe(0);
			const manifest = await readManifest(
				join(workspace.workspaceRoot, "mixed"),
			);

			expect(manifest.config.platforms).toEqual(["web", "mobile"]);
		});
	}, 120_000);

	it("keeps the project and exits 1 when install or git fails", async () => {
		await withScenarioWorkspace("no-terminal-steps", async (workspace) => {
			const { stdout: version } = await exec("pnpm", ["--version"]);
			const failingInstall = await createWithShim(
				workspace,
				await shimBin(workspace, "pnpm", [
					`if [ "$1" = "--version" ]; then echo ${version.trim()}; exit 0; fi`,
					"exit 1",
				]),
				"--no-git",
			);

			const installOutput = failingInstall.stdout + failingInstall.stderr;
			expect(failingInstall.exitCode, installOutput).toBe(1);
			expect(installOutput).toContain("install didn't finish");
			expect(
				await pathExists(
					join(workspace.workspaceRoot, "project-shimmed", "package.json"),
				),
			).toBe(true);
		});

		await withScenarioWorkspace("no-terminal-git", async (workspace) => {
			const failingGit = await createWithShim(
				workspace,
				await shimBin(workspace, "git", ["exit 1"]),
				"--no-install",
			);

			const gitOutput = failingGit.stdout + failingGit.stderr;
			expect(failingGit.exitCode, gitOutput).toBe(1);
			expect(gitOutput).toContain("couldn't create the initial commit");
			expect(
				await pathExists(
					join(workspace.workspaceRoot, "project-shimmed", "package.json"),
				),
			).toBe(true);
		});
	}, 240_000);

	it("prints one result envelope with --json", async () => {
		await withScenarioWorkspace("no-terminal-json", async (workspace) => {
			await createProject(workspace, acme);

			const preview = await tryRunForge(
				workspace.projectRoot,
				["add", "drizzle", "--dry-run", "--json"],
				{ workspaceRoot: workspace.workspaceRoot },
			);

			expect(preview.exitCode, preview.stderr).toBe(0);
			expect(parseEnvelope(preview.stdout)).toMatchObject({
				command: "add",
				status: "preview",
				written: expect.arrayContaining(["packages/db/package.json"]),
			});

			const unknown = await tryRunForge(
				workspace.projectRoot,
				["add", "no-such-addon", "--json"],
				{ workspaceRoot: workspace.workspaceRoot },
			);

			expect(unknown.exitCode, unknown.stderr).toBe(1);
			expect(parseEnvelope(unknown.stdout)).toMatchObject({
				command: "add",
				status: "error",
				message: 'We couldn\'t find the "no-such-addon" addon.',
			});

			const manifestPath = join(workspace.projectRoot, "apps/web/package.json");
			const original = await readJson<{
				dependencies: Record<string, string>;
			}>(manifestPath);

			await writeJson(manifestPath, {
				...original,
				dependencies: { ...original.dependencies, "@acme/db": "1.0.0" },
			});

			const refused = await tryRunForge(
				workspace.projectRoot,
				["add", "drizzle", "--json"],
				{ workspaceRoot: workspace.workspaceRoot },
			);

			expect(refused.exitCode, refused.stderr).toBe(2);
			expect(parseEnvelope(refused.stdout)).toMatchObject({
				command: "add",
				status: "refused",
				conflicts: [
					{
						path: "apps/web/package.json",
						key: 'dependencies["@acme/db"]',
						base: null,
						user: "1.0.0",
						forge: "workspace:*",
					},
				],
			});

			await writeJson(manifestPath, original);
			const added = await tryRunForge(
				workspace.projectRoot,
				["add", "drizzle", "--json"],
				{ workspaceRoot: workspace.workspaceRoot },
			);

			expect(added.exitCode, added.stderr).toBe(0);
			expect(parseEnvelope(added.stdout)).toMatchObject({
				command: "add",
				status: "done",
				written: expect.arrayContaining(["packages/db/package.json"]),
				message: expect.stringContaining("We added Drizzle"),
			});
		});
	}, 180_000);
});
