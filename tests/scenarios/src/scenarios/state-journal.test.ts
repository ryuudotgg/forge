import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { LockfileSchema } from "@ryuugg/core";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	commitFixture,
	expectRun,
	forgeCliPath,
	forgeEnvironment,
	pathExists,
	readLockfile,
	readManifest,
	seedProject,
	tryRunForge,
	withExplicitNones,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const referenceConfig = {
	addons: ["vitest", "github-ci", "lefthook", "commitlint"],
	authentication: "better-auth",
	authMethods: ["passkey", "email-otp"],
	authPlugins: ["organization"],
	backend: "hono",
	database: "postgresql",
	emailProvider: "resend",
	linter: "oxc",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "orpc",
	style: "tailwind",
	web: "tanstack-router",
	webName: "app",
};

const rootPackageJson = "project:surface:rootPackageJson";

const exec = promisify(execFile);

function sha256(content: string) {
	return createHash("sha256").update(content).digest("hex");
}

async function groupEnded(group: number) {
	for (let attempt = 0; attempt < 50; attempt++) {
		try {
			process.kill(-group, 0);
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code !== "EPERM")
				return true;
		}

		await new Promise((resolve) => setTimeout(resolve, 100));
	}

	return false;
}

describe("state journal", () => {
	it("leaves git status to the files an update changed", async () => {
		await withScenarioWorkspace("state-journal", async (workspace) => {
			await seedProject(workspace, referenceConfig);

			const root = workspace.projectRoot;
			const packagePath = join(root, "package.json");
			const rendered = await readFile(packagePath, "utf-8");
			const previousRender = rendered.replace(
				'"dev": "turbo run dev"',
				'"dev": "turbo run dev --old"',
			);

			const user = rendered.replace(
				'"dev": "turbo run dev"',
				'"dev": "turbo run dev --filter app"',
			);

			expect(previousRender).not.toBe(rendered);
			expect(user).not.toBe(rendered);

			const previousHash = sha256(previousRender);
			const lock = await readLockfile(root);
			const artifact = lock.artifacts[rootPackageJson];
			if (artifact?.base === undefined)
				throw new Error(`Missing Base: ${rootPackageJson}`);

			await writeFile(join(root, ".forge/bases", previousHash), previousRender);
			await writeJson(
				join(root, ".forge/lock.json"),
				Schema.encodeSync(LockfileSchema)({
					artifacts: {
						...lock.artifacts,
						[rootPackageJson]: {
							...artifact,
							base: { ...artifact.base, hash: previousHash },
							hash: previousHash,
						},
					},
				}),
			);

			await writeFile(packagePath, user);
			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);

			const refused = await tryRunForge(root, ["update"], {
				workspaceRoot: workspace.workspaceRoot,
			});

			expect(refused.exitCode, refused.stdout + refused.stderr).toBe(2);
			expect(refused.stdout + refused.stderr).toContain("--keep-user");
			const afterRefusal = await expectRun(workspace, "git", [
				"status",
				"--porcelain",
			]);

			expect(afterRefusal.stdout).toBe("");

			const kept = await tryRunForge(root, ["update", "--keep-user"], {
				workspaceRoot: workspace.workspaceRoot,
			});

			expect(kept.exitCode, kept.stdout + kept.stderr).toBe(0);
			expect(await readFile(packagePath, "utf-8")).toBe(user);
			expect(
				await pathExists(join(root, ".forge/declined/package.json.diff")),
			).toBe(true);

			const afterKeep = await expectRun(workspace, "git", [
				"status",
				"--porcelain",
				"--untracked-files=all",
			]);

			expect(
				afterKeep.stdout
					.split("\n")
					.filter((line) => line.length > 0)
					.sort(),
			).toEqual([` D .forge/bases/${previousHash}`, " M .forge/lock.json"]);
		});
	}, 240_000);

	it("rewrites state from the pre-release format on the next update", async () => {
		await withScenarioWorkspace("state-journal-v1", async (workspace) => {
			await seedProject(workspace, referenceConfig);

			const root = workspace.projectRoot;
			const manifestPath = join(root, ".forge/manifest.json");
			const lockPath = join(root, ".forge/lock.json");
			const settledManifest = await readFile(manifestPath, "utf-8");
			const settledLock = await readFile(lockPath, "utf-8");

			const manifest = await readManifest(root);
			const lock = await readLockfile(root);

			await writeJson(join(root, ".forge/manifest.json"), {
				schemaVersion: 1,
				...manifest,
				config: {
					...manifest.config,
					gitInit: false,
					installDeps: false,
					path: "./project",
				},
			});

			await writeJson(join(root, ".forge/lock.json"), {
				schemaVersion: 1,
				artifacts: Object.fromEntries(
					Object.entries(lock.artifacts).map(([id, artifact]) => [
						id.startsWith("module:") && artifact.path.endsWith("/forge.json")
							? `${id.split(":file:")[0]}:file:forge.json`
							: id,
						artifact.base === undefined
							? artifact
							: {
									...artifact,
									base: {
										...artifact.base,
										cells: undefined,
										semanticsVersion: 1,
									},
								},
					]),
				),
			});

			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);

			const update = await tryRunForge(root, ["update"], {
				workspaceRoot: workspace.workspaceRoot,
			});

			expect(update.exitCode, update.stdout + update.stderr).toBe(0);
			const migrated = await expectRun(workspace, "git", [
				"status",
				"--porcelain",
				"--untracked-files=all",
			]);

			expect(migrated.stdout.split("\n").filter(Boolean).sort()).toEqual([
				" M .forge/lock.json",
				" M .forge/manifest.json",
			]);

			expect(await readFile(manifestPath, "utf-8")).toBe(settledManifest);
			expect(await readFile(lockPath, "utf-8")).toBe(settledLock);
		});
	}, 240_000);

	it("refuses while another command holds the project and takes over a dead one", async () => {
		await withScenarioWorkspace("state-journal-lock", async (workspace) => {
			await seedProject(workspace, {
				...referenceConfig,
				addons: ["github-ci", "lefthook", "commitlint"],
			});

			const root = workspace.projectRoot;
			const lockPath = join(root, ".forge/command.lock");
			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);

			await writeJson(lockPath, {
				pid: process.pid,
				host: hostname(),
				command: ["update"],
			});

			const refused = await tryRunForge(
				root,
				["add", "vitest", "--no-install"],
				{
					workspaceRoot: workspace.workspaceRoot,
				},
			);

			expect(refused.exitCode, refused.stdout + refused.stderr).toBe(1);
			expect(refused.stdout + refused.stderr).toContain(
				"Another Forge command (forge update) is running in this project.",
			);

			const afterRefusal = await expectRun(workspace, "git", [
				"status",
				"--porcelain",
				"--untracked-files=all",
			]);

			expect(afterRefusal.stdout).toBe("");

			const exited = spawn(process.execPath, ["-e", ""]);
			await new Promise((resolve) => exited.on("exit", resolve));
			await writeJson(lockPath, {
				pid: exited.pid,
				host: hostname(),
				command: ["update"],
			});

			await writeJson(`${lockPath}.takeover`, {
				pid: exited.pid,
				host: hostname(),
				command: ["remove", "vitest"],
			});

			const added = await tryRunForge(root, ["add", "vitest", "--no-install"], {
				workspaceRoot: workspace.workspaceRoot,
			});

			expect(added.exitCode, added.stdout + added.stderr).toBe(0);
			expect(added.stdout + added.stderr).toContain(
				`forge update (process ${exited.pid}) is no longer running, so we're taking over this project.`,
			);

			expect(
				(await readManifest(root)).installs.map((entry) => entry.definitionId),
			).toContain("vitest");

			expect(await pathExists(lockPath)).toBe(false);
			expect(await pathExists(`${lockPath}.takeover`)).toBe(false);
		});
	}, 240_000);

	it("ends the install's process group when create is interrupted", async () => {
		await withScenarioWorkspace(
			"state-journal-interrupt",
			async (workspace) => {
				const bin = join(workspace.workspaceRoot, "bin");
				const groupPath = join(workspace.workspaceRoot, "install-group");
				const { stdout: version } = await exec("pnpm", ["--version"]);
				await mkdir(bin, { recursive: true });
				await writeFile(
					join(bin, "pnpm"),
					[
						"#!/bin/sh",
						`if [ "$1" = "--version" ]; then echo ${version.trim()}; exit 0; fi`,
						`if [ "$1" = "install" ]; then sleep 300 & echo $$ > ${JSON.stringify(`${groupPath}.draft`)}; mv ${JSON.stringify(`${groupPath}.draft`)} ${JSON.stringify(groupPath)}; wait; fi`,
					].join("\n"),
				);

				await chmod(join(bin, "pnpm"), 0o755);
				const configPath = join(workspace.workspaceRoot, "forge.config.json");
				await writeJson(
					configPath,
					withExplicitNones({
						...referenceConfig,
						name: "acme",
						path: "./project",
						platforms: ["web"],
						runtime: "Node.js",
						slug: "acme",
					}),
				);

				const forge = spawn(
					process.execPath,
					[forgeCliPath, "create", "--config", configPath, "--no-git"],
					{
						cwd: workspace.workspaceRoot,
						env: {
							...process.env,
							...forgeEnvironment(workspace.workspaceRoot),
							CI: "true",
							FORCE_COLOR: "0",
							PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
						},
					},
				);

				let output = "";
				forge.stdout.on("data", (chunk: Buffer) => {
					output += chunk.toString();
				});

				forge.stderr.on("data", (chunk: Buffer) => {
					output += chunk.toString();
				});

				const exited = new Promise<number | null>((resolve) =>
					forge.on("exit", resolve),
				);

				const deadline = Date.now() + 120_000;
				while (!(await pathExists(groupPath))) {
					if (forge.exitCode !== null || Date.now() > deadline) {
						forge.kill("SIGKILL");
						throw new Error(output);
					}

					await new Promise((resolve) => setTimeout(resolve, 100));
				}

				const group = Number((await readFile(groupPath, "utf-8")).trim());
				expect(group).toBeGreaterThan(0);
				forge.kill("SIGINT");

				expect(await exited, output).toBe(130);
				expect(await groupEnded(group)).toBe(true);

				const forgeDirectory = await readdir(
					join(workspace.projectRoot, ".forge"),
				);

				expect(
					forgeDirectory.filter((entry) => entry.startsWith(".staging-")),
				).toEqual([]);

				expect(forgeDirectory).not.toContain("state.json");
			},
		);
	}, 240_000);
});
