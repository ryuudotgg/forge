import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { dockerBase } from "../docker-configs";
import { expoConfig, linkedExpoSettings } from "../smoke-configs";
import {
	addAddon,
	createProject,
	projectTree,
	readJson,
	removeAddon,
	runForge,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";
import { packedCli } from "../utils/packed";

const path = ".github/workflows/deploy.yml";
const fixture = await readFile(
	new URL("../fixtures/github-workflow.json.fixture", import.meta.url),
);

const validate = new Ajv({ strict: false, validateFormats: false }).compile(
	JSON.parse(fixture.toString()),
);

const web = { web: "nextjs", backend: "self", packageManager: "pnpm" };
const providers = [
	{
		id: "cloudflare-api",
		config: dockerBase,
		directory: "apps/server",
		token: "CLOUDFLARE_API_TOKEN",
		variables: ["CLOUDFLARE_ACCOUNT_ID"],
		call: "wrangler deploy --config wrangler.jsonc",
	},
	{
		id: "fly-api",
		config: dockerBase,
		directory: ".",
		token: "FLY_API_TOKEN",
		variables: ["FLY_APP"],
		call: "flyctl deploy --remote-only --app demo",
	},
	{
		id: "railway-api",
		config: dockerBase,
		directory: ".",
		token: "RAILWAY_TOKEN",
		variables: ["RAILWAY_SERVICE"],
		call: "railway up --ci --service demo",
	},
	{
		id: "vercel-web",
		config: web,
		directory: ".",
		token: "VERCEL_TOKEN",
		variables: ["VERCEL_ORG_ID", "VERCEL_PROJECT_ID"],
		call: "vercel deploy --prod",
	},
	{
		id: "expo-eas",
		config: expoConfig("trpc"),
		directory: "apps/mobile",
		token: "EXPO_TOKEN",
		variables: [],
		call: "eas build --profile preview --platform android --non-interactive --wait",
	},
];

interface Step {
	readonly uses?: string;
	readonly run?: string;
	readonly env?: Record<string, string>;
	readonly "working-directory"?: string;
}

interface Job {
	readonly steps: Step[];
}

async function workflow(root: string, directory: string) {
	const source = await readFile(join(root, path), "utf8");
	const yaml: { jobs: { preflight: Job; deploy: Job } } = parse(source);
	expect(validate(yaml), JSON.stringify(validate.errors)).toBe(true);
	const { preflight, deploy } = yaml.jobs;
	expect(yaml).toEqual({
		name: "Deploy",
		on: { workflow_dispatch: null },
		permissions: { contents: "read" },
		concurrency: { group: "deploy-production", "cancel-in-progress": false },
		jobs: {
			preflight: {
				if: "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
				"runs-on": "ubuntu-latest",
				steps: expect.any(Array),
			},
			deploy: {
				needs: "preflight",
				"runs-on": "ubuntu-latest",
				environment: "production",
				steps: expect.any(Array),
			},
		},
	});

	expect(preflight.steps[0]?.env).toEqual({
		DEFAULT_BRANCH: `\${{ github.event.repository.default_branch }}`,
	});

	const setup: { runs: Job } = parse(
		await readFile(join(root, "tooling/github/setup/action.yml"), "utf8"),
	);

	for (const job of [preflight, deploy])
		expect(job.steps.filter((step) => step.uses)).toEqual([
			{
				uses: expect.stringMatching(/^actions\/checkout@[a-f0-9]{40}$/),
				with: { "persist-credentials": false },
			},
			...(job === preflight || directory !== "."
				? [{ uses: "./tooling/github/setup" }]
				: []),
		]);

	for (const step of setup.runs.steps)
		if (step.uses) expect(step.uses).toMatch(/@[a-f0-9]{40}$/);

	expect(source).not.toMatch(
		/inputs\.|upload-artifact|continue-on-error|GITHUB_(OUTPUT|ENV|STEP_SUMMARY)/,
	);

	expect(
		JSON.stringify([preflight, setup, deploy.steps.slice(0, -1)]),
	).not.toMatch(/secrets\.|vars\./);

	for (const step of [
		...preflight.steps,
		...setup.runs.steps,
		...deploy.steps,
	]) {
		expect(step).not.toHaveProperty("if");
		expect(step.run ?? "").not.toContain("${{");
	}

	const ci: { jobs: Record<string, Job> } = parse(
		await readFile(join(root, ".github/workflows/ci.yml"), "utf8"),
	);

	const checks = Object.values(ci.jobs).flatMap((job) =>
		job.steps.flatMap((step) => step.run ?? []),
	);

	expect(preflight.steps.slice(1).flatMap((step) => step.run ?? [])).toEqual(
		checks,
	);

	const install = setup.runs.steps.flatMap((step) => step.run ?? []);
	expect(install).toEqual(["pnpm install --frozen-lockfile"]);
	const commands = preflight.steps.flatMap((step) =>
		step.uses === "./tooling/github/setup" ? install : (step.run ?? []),
	);

	return { preflight: commands, deploy: deploy.steps, install };
}

const credential = "mock-credential-$(touch injected)";
async function stubProviders(root: string, temp: string, token: string) {
	const bin = join(temp, "cli/bin");
	await mkdir(bin, { recursive: true });
	const script = `#!/bin/bash
set -eu
test "$${token}" = '${credential}'
echo "$${token}"
echo "$${token}" >&2
echo "\${0##*/} $*" >> "$RUNNER_TEMP/calls"
if [[ -n "$FAIL" ]]; then
  echo "$FAIL: private provider output" >&2
  exit 17
fi
`;

	for (const name of ["flyctl", "railway", "eas", "vercel", "wrangler"])
		await writeFile(
			join(name === "flyctl" || name === "railway" ? temp : bin, name),
			script,
			{
				mode: 0o755,
			},
		);

	const worker =
		token === "CLOUDFLARE_API_TOKEN"
			? (
					await readJson<{ scripts: Record<string, string> }>(
						join(root, "apps/server/package.json"),
					)
				).scripts["deploy:worker"]
			: "exit 1";

	return `pnpm() {
  if [[ "$1" == deploy:worker ]]; then
    ${worker}
    return
  fi
  echo "$*"
  test "$1" != "$FAIL"
}
npm() { [[ "$*" =~ @[0-9]+\\.[0-9]+\\.[0-9]+$ ]]; }
curl() { return 0; }
sha256sum() { cat >/dev/null; }
tar() { return 0; }`;
}

describe("github-deploy", () => {
	it("rejects invalid triggers against the pinned GitHub workflow schema", () => {
		const source =
			"https://raw.githubusercontent.com/SchemaStore/schemastore/master/src/schemas/json/github-workflow.json";

		expect(createHash("sha256").update(fixture).digest("hex"), source).toBe(
			"dc7058e3ec7d8bd25530d63120544f2b0b8331c0ca34db0ec0850fe8e8aa5560",
		);

		expect(
			validate({
				on: "unknown_event",
				jobs: {
					check: { "runs-on": "ubuntu-latest", steps: [{ run: "true" }] },
				},
			}),
		).toBe(false);
	});

	it.each(providers)(
		"dispatches only $id after successful checks",
		async ({ id, config, directory, token, variables, call }) => {
			await withScenarioWorkspace("deploy", async (workspace) => {
				const root = workspace.projectRoot;
				const temp = workspace.workspaceRoot;
				const docker =
					id === "fly-api" || id === "railway-api" ? ["docker-api"] : [];

				await createProject(workspace, {
					...config,
					linter: "biome",
					addons: ["github-ci", "github-deploy", id, ...docker, "vitest"],
				});

				const { preflight, deploy, install } = await workflow(root, directory);
				const release = deploy.at(-1);
				if (!release?.run) throw new Error("Missing Deployment Command");

				expect(release["working-directory"]).toBe(directory);
				expect(release.env).toEqual({
					[token]: `\${{ secrets.${token} }}`,
					...Object.fromEntries(
						variables.map((key) => [key, `\${{ vars.${key} }}`]),
					),
				});

				const readme = (await readFile(join(root, "README.md"), "utf8")).split(
					"## Deploy from GitHub Actions",
				)[1];

				for (const term of [
					"Required reviewers",
					"default branch",
					"production",
					"Run workflow",
					"roll back",
					token,
					...variables,
				])
					expect(readme).toContain(term);

				const stub = await stubProviders(root, temp, token);
				const calls = join(temp, "calls");
				const settings = {
					[token]: credential,
					...Object.fromEntries(variables.map((key) => [key, "demo"])),
				};

				const run = (
					commands: string[],
					cwd = root,
					env: Record<string, string> = {},
				) => {
					const result = spawnSync(
						"bash",
						["-eo", "pipefail", "-c", [stub, ...commands].join("\n")],
						{
							cwd,
							encoding: "utf8",
							env: {
								PATH: `${temp}/cli/bin:${process.env.PATH}`,
								RUNNER_TEMP: temp,
								DEFAULT_BRANCH: "trunk",
								GITHUB_REF: "refs/heads/trunk",
								FAIL: "",
								...env,
							},
						},
					);

					expect(result.stdout + result.stderr).not.toContain(credential);
					return result;
				};

				for (const GITHUB_REF of [
					"refs/heads/Trunk",
					"refs/tags/trunk",
					"refs/heads/test$(touch injected)",
				])
					expect(run(preflight, root, { GITHUB_REF }).status).toBe(1);

				for (const FAIL of ["install", "check", "check:ws", "typecheck", "run"])
					expect(run(preflight, root, { FAIL }).status).toBe(1);

				const checked = run(preflight);
				expect(checked.status, checked.stderr).toBe(0);
				expect(checked.stdout.trim().split("\n")).toEqual([
					"install --frozen-lockfile",
					"check",
					"check:ws",
					"typecheck",
					"run test",
				]);

				expect(run(install, root, { FAIL: "install" }).status).toBe(1);

				for (const step of deploy.slice(0, -1)) {
					if (!step.run) continue;

					const cwd = join(root, step["working-directory"] ?? ".");
					if (id === "expo-eas") {
						expect(run([step.run], cwd).status).not.toBe(0);
						await writeJson(join(cwd, "app.json"), {
							expo: linkedExpoSettings,
						});
					}

					const prepared = run([step.run], cwd);
					expect(prepared.status, prepared.stderr).toBe(0);
				}

				const cwd = join(root, directory);
				for (const key of Object.keys(settings))
					expect(
						run([release.run], cwd, { ...settings, [key]: "" }).status,
					).not.toBe(0);

				await expect(readFile(calls)).rejects.toMatchObject({ code: "ENOENT" });
				const result = run([release.run], cwd, settings);
				expect(result.status, result.stderr).toBe(0);
				expect(await readFile(calls, "utf8")).toBe(`${call}\n`);
				for (const [FAIL, reason] of Object.entries({
					"Build failed": "Build failed",
					ETIMEDOUT: "Network error",
					Unauthorized: "Access denied",
					"Invalid configuration": "Configuration error",
					"Other failure": "Deployment failed",
				})) {
					const failed = run([release.run], cwd, { ...settings, FAIL });
					expect(failed.status).toBe(17);
					expect(failed.stdout).toContain(`::error::${reason}`);
					expect(failed.stdout + failed.stderr).not.toContain(
						"private provider output",
					);
				}

				expect(Object.keys(await projectTree(root))).not.toContainEqual(
					expect.stringMatching(/(^|\/)injected$/),
				);
			});
		},
	);

	it.each([
		{ addons: ["github-deploy", "vercel-web"], issue: /github-ci/ },
		{ addons: ["github-ci", "github-deploy"], issue: /deployment provider/ },
		{
			addons: ["github-ci", "github-deploy", "vercel-web", "expo-eas"],
			issue: /deployment provider/,
		},
	])(
		"rejects invalid selections before writing $addons",
		async ({ addons, issue }) => {
			await withScenarioWorkspace("deploy-invalid", async (workspace) => {
				await expect(
					createProject(workspace, { ...web, addons }),
				).rejects.toThrow(issue);

				expect(await projectTree(workspace.projectRoot)).toEqual({});
			});
		},
	);

	it("protects prerequisites and leaves CI and updates intact through the packaged lifecycle", async () => {
		await withScenarioWorkspace("deploy-packed", async (workspace) => {
			const cli = await packedCli(workspace);
			const root = workspace.projectRoot;
			await createProject(
				workspace,
				{ ...web, addons: ["github-ci", "github-updates"] },
				cli,
			);

			const plain = await projectTree(root);
			await expect(addAddon(root, "github-deploy", cli)).rejects.toThrow(
				/deployment provider/,
			);

			expect(await projectTree(root)).toEqual(plain);

			await addAddon(root, "vercel-web", cli);
			const before = await projectTree(root);
			const preview = await runForge(
				root,
				["add", "github-deploy", "--dry-run"],
				cli,
			);

			expect(preview.stdout).toContain(path);
			expect(await projectTree(root)).toEqual(before);

			const file = join(root, path);
			await writeFile(file, "name: Mine\n");
			await expect(addAddon(root, "github-deploy", cli)).rejects.toThrow(path);
			expect(await readFile(file, "utf8")).toBe("name: Mine\n");
			await rm(file);

			await addAddon(root, "github-deploy", cli);
			const added = await projectTree(root);
			expect(added[path]).toBeDefined();
			for (const id of ["github-ci", "vercel-web"])
				await expect(removeAddon(root, id, cli)).rejects.toThrow(
					/GitHub Deploy|github-deploy/,
				);

			expect(await projectTree(root)).toEqual(added);

			await updateProject(root, cli);
			const updated = await projectTree(root);
			await updateProject(root, cli);
			expect(await projectTree(root)).toEqual(updated);

			await removeAddon(root, "github-deploy", cli);
			const removed = await projectTree(root);
			expect(removed[path]).toBeUndefined();
			expect(removed["README.md"]).toBe(before["README.md"]);
			for (const other of [
				".github/workflows/ci.yml",
				".github/workflows/forge-update.yml",
				"tooling/github/setup/action.yml",
				"package.json",
			])
				for (const tree of [added, updated, removed])
					expect(tree[other], other).toBe(before[other]);

			await addAddon(root, "github-deploy", cli);
			const edited = (await readFile(file, "utf8")).replace(
				"name: Deploy",
				"name: Publish",
			);

			await writeFile(file, edited);
			await updateProject(root, cli);
			await expect(removeAddon(root, "github-deploy", cli)).rejects.toThrow(
				path,
			);

			expect(await readFile(file, "utf8")).toBe(edited);
		});
	});
});
