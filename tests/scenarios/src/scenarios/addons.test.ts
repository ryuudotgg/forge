import { appendFile, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	addAddon,
	commitFixture,
	createProject,
	expectCleanTree,
	expectRun,
	pathExists,
	projectTree,
	readJson,
	removeAddon,
	runCommand,
	runForge,
	seedProject,
	updateProject,
	withScenarioWorkspace,
} from "../utils/harness";
import { packPackage } from "../utils/packed";

const optInFiles = [
	".github/workflows/ci.yml",
	".vscode/extensions.json",
	".vscode/settings.json",
	"commitlint.config.ts",
	"lefthook.yml",
	"packages/shared/forge.json",
	"tooling/github/package.json",
	"tooling/github/setup/action.yml",
];

const lefthookPreCommitYaml = `pre-commit:
  jobs:
    - run: pnpm check:fix --staged --no-errors-on-unmatched
    - run: git update-index --again
`;

const lefthookFullYaml = `commit-msg:
  jobs:
    - run: pnpm exec commitlint --edit {1}

${lefthookPreCommitYaml}`;

interface PackageJson {
	readonly dependencies?: Record<string, string>;
	readonly devDependencies?: Record<string, string>;
	readonly name?: string;
	readonly scripts?: Record<string, string>;
}

interface AddonsManifest {
	readonly config: { readonly addons?: ReadonlyArray<string> };
	readonly installs: Array<{
		definitionId: string;
		targets: Array<{ kind: string }>;
	}>;
}

describe("addons", () => {
	it.each([
		"cloudflare-api",
		"docker-api",
		"expo-eas",
		"fly-api",
		"github-deploy",
		"github-updates",
		"local-services",
		"production-check",
		"railway-api",
		"redis-cache",
		"vercel-web",
	])("lists %s as an available tooling addon", async (id) => {
		await withScenarioWorkspace(`${id}-catalog`, async ({ workspaceRoot }) => {
			const listed = await runForge(workspaceRoot, ["list", "--json"]);
			const info = await runForge(workspaceRoot, ["info", id, "--json"]);

			const entry = expect.objectContaining({
				id,
				kind: "addon",
				category: "tooling",
				available: true,
			});

			expect(JSON.parse(listed.stdout)).toMatchObject({
				entries: expect.arrayContaining([entry]),
			});

			expect(JSON.parse(info.stdout)).toMatchObject({ entry });
		});
	});

	it("keeps Redis credentials out of the generated browser environment", async () => {
		await withScenarioWorkspace(
			"redis-browser",
			async ({ workspaceRoot, projectRoot: root }) => {
				const sentinel = "private-redis-sentinel";
				const url = `redis://:${sentinel}@localhost:6379`;
				const created = await runForge(
					workspaceRoot,
					[
						"create",
						"--yes",
						"--name",
						"project",
						"--web",
						"tanstack-router",
						"--backend",
						"hono",
						"--rpc",
						"none",
						"--database",
						"none",
						"--style",
						"none",
						"--email",
						"none",
						"--addon",
						"redis-cache",
						"--no-install",
						"--no-git",
					],
					{ env: { REDIS_URL: url } },
				);

				expect(created.stdout + created.stderr).not.toContain(sentinel);
				expect(await readFile(join(root, ".env.example"), "utf8")).toContain(
					'REDIS_URL=""',
				);

				await appendFile(join(root, ".env"), `\nREDIS_URL="${url}"\n`);

				await expectRun({ workspaceRoot, projectRoot: root }, "pnpm", [
					"install",
					"--no-frozen-lockfile",
				]);

				const build = await runCommand("pnpm", ["build"], {
					cwd: join(root, "apps/web"),
					env: { REDIS_URL: url },
				});

				expect(build.stdout + build.stderr).not.toContain(sentinel);
				expect(build.exitCode, build.stderr).toBe(0);
				const dist = join(root, "apps/web/dist");
				const files = await readdir(dist, {
					recursive: true,
					withFileTypes: true,
				});

				expect(files.some((file) => file.name.endsWith(".js"))).toBe(true);

				for (const file of files)
					if (file.isFile())
						expect(
							(await readFile(join(file.parentPath, file.name))).includes(
								sentinel,
							),
						).toBe(false);
			},
		);
	}, 120_000);

	it.each(["express", "fastify", "elysia", "self", "none"])(
		"rejects redis-cache with %s before writing",
		async (backend) => {
			await withScenarioWorkspace("redis-refused", async (workspace) => {
				await expect(
					createProject(workspace, {
						web: backend === "self" ? "nextjs" : "tanstack-router",
						backend,
						addons: ["redis-cache"],
					}),
				).rejects.toThrow(/redis-cache.*Hono/);

				expect(await projectTree(workspace.projectRoot)).toEqual({});
			});
		},
	);

	it("upgrades and removes the packaged update workflow independently of CI", async () => {
		await withScenarioWorkspace("github-updates", async (workspace) => {
			const { workspaceRoot, projectRoot: root } = workspace;
			const { tarballPath } = await packPackage("cli", workspaceRoot);
			await expectRun(workspace, "tar", [
				"-xzf",
				tarballPath,
				"-C",
				workspaceRoot,
			]);

			const pkg = join(workspaceRoot, "package");
			const cli = { cliPath: join(pkg, "dist/index.mjs") };
			const template = join(pkg, "templates/tooling/github/forge-update.yml");
			const current = await readFile(template, "utf8");

			const workflow = join(root, ".github/workflows/forge-update.yml");
			const readme = join(root, "README.md");
			const ciFiles = [
				".github/workflows/ci.yml",
				"tooling/github/setup/action.yml",
				"tooling/github/package.json",
			];

			const readCi = () =>
				Promise.all(ciFiles.map((file) => readFile(join(root, file), "utf8")));

			await writeFile(
				template,
				current.replace("name: Forge update", "name: Old update"),
			);

			await createProject(
				workspace,
				{
					addons: ["github-updates"],
					packageManager: "pnpm",
					web: "tanstack-router",
					webApps: [{ name: "site", framework: "nextjs" }],
				},
				cli,
			);

			expect(await readFile(workflow, "utf8")).toContain("name: Old update");

			for (const file of ciFiles)
				expect(await pathExists(join(root, file))).toBe(false);

			await addAddon(root, "github-ci", cli);
			const ci = await readCi();
			expect(await readFile(workflow, "utf8")).toContain("name: Old update");

			await writeFile(template, current);
			await updateProject(root, cli);
			const upgraded = await readFile(workflow, "utf8");

			expect(upgraded).toContain("name: Forge update");
			expect(upgraded).toContain("resolveForge().then(prepare)");
			expect(upgraded).toContain("  report:");
			expect(upgraded).toContain("pull-requests: write");
			expect(upgraded).not.toMatch(/[ \t]+$/m);

			const before = await projectTree(root);
			await updateProject(root, cli);
			expect(await projectTree(root)).toEqual(before);

			await removeAddon(root, "github-updates", cli);
			expect(await pathExists(workflow)).toBe(false);
			expect(await readFile(readme, "utf8")).not.toContain("GITHUB_TOKEN");
			expect(await readCi()).toEqual(ci);

			await addAddon(root, "github-updates", cli);
			expect(await readFile(workflow, "utf8")).toBe(upgraded);
			expect(await readCi()).toEqual(ci);

			const instructions = await readFile(readme, "utf8");
			expect(instructions).toContain(
				"Allow GitHub Actions to create and approve pull requests",
			);

			expect(instructions).toContain(
				"pnpm dlx @ryuugg/forge@latest update --check",
			);

			expect(instructions).toContain("GITHUB_TOKEN");
			expect(instructions).toContain("manual CI run");
		});
	}, 240_000);

	it("leaves GitHub CI unchanged when adding and removing Vitest", async () => {
		await withScenarioWorkspace("addons-ci-tests", async (workspace) => {
			await createProject(workspace, {
				addons: ["github-ci"],
				linter: "biome",
				packageManager: "pnpm",
				web: "nextjs",
			});

			const root = workspace.projectRoot;
			const workflow = join(root, ".github/workflows/ci.yml");
			expect(
				await pathExists(join(root, ".github/workflows/forge-update.yml")),
			).toBe(false);

			const ci = await readFile(workflow, "utf8");
			const testScript = async () =>
				(await readJson<PackageJson>(join(root, "package.json"))).scripts?.test;

			expect(await testScript()).toBeUndefined();
			expect(ci).toContain("run: pnpm check\n");
			expect(ci).toContain("run: pnpm check:ws");
			expect(ci).toContain("run: pnpm typecheck");
			expect(ci).toContain("pnpm run test");
			expect(
				await readFile(join(root, "tooling/github/setup/action.yml"), "utf8"),
			).toContain("pnpm install --frozen-lockfile");

			await addAddon(root, "vitest");
			expect(await testScript()).toBe("turbo run test");
			expect(await readFile(workflow, "utf8")).toBe(ci);

			await removeAddon(root, "vitest");
			expect(await testScript()).toBeUndefined();
			expect(await readFile(workflow, "utf8")).toBe(ci);

			await updateProject(root);
			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);
			await updateProject(root);
			await expectCleanTree(workspace);
		});
	}, 240_000);

	it("generates opt-in tooling and the shared package when selected", async () => {
		await withScenarioWorkspace("addons-full", async (workspace) => {
			await createProject(workspace, {
				addons: ["commitlint", "github-ci", "lefthook", "shared", "vscode"],
				linter: "biome",
				packageManager: "pnpm",
				web: "nextjs",
			});

			for (const file of optInFiles)
				expect(await pathExists(join(workspace.projectRoot, file)), file).toBe(
					true,
				);

			const manifest = await readJson<{
				installs: Array<{ definitionId: string }>;
			}>(join(workspace.projectRoot, ".forge/manifest.json"));

			expect(manifest.installs.map((entry) => entry.definitionId)).toEqual(
				expect.arrayContaining([
					"commitlint",
					"github-ci",
					"lefthook",
					"shared",
					"vscode",
				]),
			);

			const root = await readJson<PackageJson>(
				join(workspace.projectRoot, "package.json"),
			);

			const shared = await readJson<PackageJson>(
				join(workspace.projectRoot, "packages/shared/package.json"),
			);

			expect(root.scripts?.prepare).toBe(
				"node -e \"try{require.resolve('lefthook/package.json');if(require('node:fs').existsSync('.git'))process.exit(1)}catch{}\" || lefthook install",
			);

			expect(root.devDependencies?.lefthook).toBe("catalog:");
			expect(root.devDependencies?.["@commitlint/cli"]).toBe("catalog:");

			const lefthook = await readFile(
				join(workspace.projectRoot, "lefthook.yml"),
				"utf-8",
			);

			expect(lefthook).toBe(lefthookFullYaml);

			const ci = await readFile(
				join(workspace.projectRoot, ".github/workflows/ci.yml"),
				"utf-8",
			);

			expect(ci).toContain("run: pnpm check");
			expect(ci).toContain("run: pnpm check:ws");
			expect(ci).toContain("run: pnpm typecheck");
			expect(ci).toContain("uses: ./tooling/github/setup");

			const vscodeSettings = await readJson<Record<string, unknown>>(
				join(workspace.projectRoot, ".vscode/settings.json"),
			);

			expect(vscodeSettings["editor.defaultFormatter"]).toBe("biomejs.biome");

			expect(shared.name).toBe("@acme/shared");
			expect(shared.dependencies?.nanoid).toBe("catalog:");
			expect(
				await pathExists(
					join(workspace.projectRoot, "packages/shared/src/index.ts"),
				),
			).toBe(true);
		});
	}, 240_000);

	it("keeps the core lean without addons and installs them later via add", async () => {
		await withScenarioWorkspace("addons-lean", async (workspace) => {
			await createProject(workspace, {
				linter: "biome",
				packageManager: "pnpm",
				web: "nextjs",
			});

			for (const file of optInFiles)
				expect(await pathExists(join(workspace.projectRoot, file)), file).toBe(
					false,
				);

			const root = await readJson<PackageJson>(
				join(workspace.projectRoot, "package.json"),
			);

			expect(root.scripts?.prepare).toBeUndefined();
			expect(root.devDependencies?.lefthook).toBeUndefined();
			expect(root.devDependencies?.["@commitlint/cli"]).toBeUndefined();

			await addAddon(workspace.projectRoot, "lefthook");

			const lefthookOnly = await readFile(
				join(workspace.projectRoot, "lefthook.yml"),
				"utf-8",
			);

			expect(lefthookOnly).toBe(lefthookPreCommitYaml);
			expect(
				await pathExists(join(workspace.projectRoot, "commitlint.config.ts")),
			).toBe(false);

			const rootWithHooks = await readJson<PackageJson>(
				join(workspace.projectRoot, "package.json"),
			);

			expect(rootWithHooks.scripts?.prepare).toBe(
				"node -e \"try{require.resolve('lefthook/package.json');if(require('node:fs').existsSync('.git'))process.exit(1)}catch{}\" || lefthook install",
			);

			await addAddon(workspace.projectRoot, "commitlint");

			const lefthookWithCommitlint = await readFile(
				join(workspace.projectRoot, "lefthook.yml"),
				"utf-8",
			);

			expect(lefthookWithCommitlint).toBe(lefthookFullYaml);
			expect(
				await pathExists(join(workspace.projectRoot, "commitlint.config.ts")),
			).toBe(true);

			await addAddon(workspace.projectRoot, "shared");

			expect(
				await pathExists(
					join(workspace.projectRoot, "packages/shared/forge.json"),
				),
			).toBe(true);

			expect(
				await pathExists(
					join(workspace.projectRoot, "packages/shared/src/index.ts"),
				),
			).toBe(true);

			const sharedPackageJson = await readJson<PackageJson>(
				join(workspace.projectRoot, "packages/shared/package.json"),
			);

			expect(sharedPackageJson.name).toBe("@acme/shared");

			const manifest = await readJson<AddonsManifest>(
				join(workspace.projectRoot, ".forge/manifest.json"),
			);

			expect(manifest.config.addons).toEqual([
				"lefthook",
				"commitlint",
				"shared",
			]);

			expect(manifest.installs).toContainEqual({
				definitionId: "lefthook",
				targets: [{ kind: "project" }],
			});

			expect(manifest.installs).toContainEqual({
				definitionId: "commitlint",
				targets: [{ kind: "project" }],
			});

			expect(manifest.installs).toContainEqual({
				definitionId: "shared",
				targets: [{ kind: "project" }],
			});

			await updateProject(workspace.projectRoot);

			const lefthookAfterUpdate = await readFile(
				join(workspace.projectRoot, "lefthook.yml"),
				"utf-8",
			);

			expect(lefthookAfterUpdate).toBe(lefthookFullYaml);
		});
	}, 240_000);

	it("ends add and remove with a completion line and skips a repeat add", async () => {
		await withScenarioWorkspace("addons-completion", async (workspace) => {
			await seedProject(workspace, {
				linter: "biome",
				packageManager: "pnpm",
				web: "nextjs",
			});

			const added = await addAddon(workspace.projectRoot, "commitlint");
			expect(added.stdout).toContain(
				'We added commitlint. Run "pnpm install" to update your dependencies.',
			);

			const state = async () =>
				await Promise.all(
					[".forge/manifest.json", ".forge/lock.json"].map(
						async (file) =>
							await readFile(join(workspace.projectRoot, file), "utf-8"),
					),
				);

			const before = await state();
			const repeated = await addAddon(workspace.projectRoot, "commitlint");

			expect(repeated.stdout).toContain("commitlint is already installed.");
			expect(await state()).toEqual(before);

			const removed = await removeAddon(workspace.projectRoot, "commitlint");
			expect(removed.stdout).toContain(
				'We removed commitlint. Run "pnpm install" to update your dependencies.',
			);
		});
	}, 240_000);
});
