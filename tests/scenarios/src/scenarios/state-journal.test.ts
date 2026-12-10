import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LockfileSchema } from "@ryuugg/core";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	commitFixture,
	createProject,
	expectRun,
	pathExists,
	readLockfile,
	readManifest,
	tryRunForge,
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

function sha256(content: string) {
	return createHash("sha256").update(content).digest("hex");
}

describe("state journal", () => {
	it("leaves git status to the files an update changed", async () => {
		await withScenarioWorkspace("state-journal", async (workspace) => {
			await createProject(workspace, referenceConfig);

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

			const refused = await tryRunForge(root, ["update", "--no-install"], {
				workspaceRoot: workspace.workspaceRoot,
			});

			expect(refused.exitCode, refused.stdout + refused.stderr).toBe(1);
			expect(refused.stdout + refused.stderr).toContain("--keep-user");
			const afterRefusal = await expectRun(workspace, "git", [
				"status",
				"--porcelain",
			]);

			expect(afterRefusal.stdout).toBe("");

			const kept = await tryRunForge(
				root,
				["update", "--keep-user", "--no-install"],
				{ workspaceRoot: workspace.workspaceRoot },
			);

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
			await createProject(workspace, referenceConfig);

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
									base: { ...artifact.base, semanticsVersion: 1 },
								},
					]),
				),
			});

			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);

			const update = await tryRunForge(root, ["update", "--no-install"], {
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
});
