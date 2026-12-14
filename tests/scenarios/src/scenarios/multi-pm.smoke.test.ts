import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { compareCliVersions } from "@ryuugg/core";
import { forgeUpdateProducer } from "@ryuugg/generators";
import { describe, expect, it } from "vitest";
import { multiPmCases, multiPmConfig } from "../smoke-configs";
import { resolvedVersions } from "../utils/drift";
import {
	commitFixture,
	createProject,
	expectInstallAndTypecheck,
	expectRun,
	forgeCliPath,
	readJson,
	runCommand,
	type ScenarioProject,
	withScenarioWorkspace,
} from "../utils/harness";
import {
	type PackageManagerId,
	packageManagerPins,
} from "../utils/install-snapshot";
import { plantVersion, readVersion } from "../utils/versions";

async function prepare(workspace: ScenarioProject, checkout: string) {
	const { workspaceRoot } = workspace;
	const projectRoot = join(workspaceRoot, checkout);
	const output = join(workspaceRoot, `${checkout}-preview`);
	await expectRun(workspace, "git", ["clone", "-q", ".", projectRoot]);
	await mkdir(output);

	const head = await expectRun(workspace, "git", ["rev-parse", "HEAD"]);
	const result = await runCommand(
		process.execPath,
		["--input-type=commonjs", "-", forgeCliPath],
		{
			cwd: projectRoot,
			input: `${forgeUpdateProducer()}\nprepare(process.argv[2])`,
			env: {
				RUNNER_TEMP: workspaceRoot,
				FORGE_PREVIEW: output,
				GITHUB_SHA: head.stdout.trim(),
			},
		},
	);
	expect(result.exitCode, result.stderr).toBe(0);

	const report = await readJson<unknown>(join(output, "result.json"));
	return { report, patch: join(output, "patch.diff") };
}

async function verifyUpdate(workspace: ScenarioProject, pm: PackageManagerId) {
	const pins = packageManagerPins[pm];
	const path = pm === "pnpm" ? "pnpm-workspace.yaml" : "package.json";
	const name = "@biomejs/biome";
	const before = await readFile(join(workspace.projectRoot, path), "utf8");
	const current = readVersion(before, path, name);
	const stale = "2.3.0";
	const base = readVersion(before, path, "sherif");
	const kept = "1.13.0";
	expect(compareCliVersions(kept, base.replace(/^[~^]/, ""))).toBe(1);

	await plantVersion(workspace, path, "sherif", { base, project: kept });
	await plantVersion(workspace, path, name, { base: stale, project: stale });
	const resolve = await runCommand(
		pm,
		[
			...pins.resolve,
			...(pm === "pnpm" || pm === "bun" ? ["--ignore-scripts"] : []),
		],
		{
			cwd: workspace.projectRoot,
			env: { YARN_ENABLE_SCRIPTS: "false" },
		},
	);
	expect(resolve.exitCode, resolve.stderr).toBe(0);

	await expectRun(workspace, "git", ["init", "-q"]);
	await commitFixture(workspace);
	const { report, patch } = await prepare(workspace, "producer");
	expect(report).toMatchObject({
		status: "changed",
		paths: expect.arrayContaining([path, pins.lockfile, ".forge/lock.json"]),
	});

	const fresh = {
		...workspace,
		projectRoot: join(workspace.workspaceRoot, "fresh"),
	};
	await expectRun(workspace, "git", ["clone", "-q", ".", fresh.projectRoot]);
	await expectRun(fresh, "git", ["apply", "--index", patch]);
	const after = await readFile(join(fresh.projectRoot, path), "utf8");
	expect(readVersion(after, path, name)).toBe(current);
	expect(readVersion(after, path, "sherif")).toBe(kept);
	const lock = await readFile(join(fresh.projectRoot, pins.lockfile), "utf8");
	expect(resolvedVersions(pins.lockfile, lock).get("sherif")).toEqual(
		new Set([kept]),
	);
	await commitFixture(fresh);
	const flags = pm === "yarn" ? ["--mode=skip-build"] : ["--ignore-scripts"];
	await expectRun(fresh, pm, [...pins.frozen, ...flags]);
	expect((await prepare(fresh, "second")).report).toMatchObject({
		status: "clean",
	});
}

describe.runIf(process.env.FORGE_SMOKE === "1")("multi-pm smoke", () => {
	it.each(multiPmCases)(
		"installs and typechecks %s %s project",
		async (_article, pm, packageManager) => {
			await withScenarioWorkspace(`smoke-${pm}`, async (workspace) => {
				await createProject(workspace, multiPmConfig(packageManager), {
					install: true,
				});

				await expectInstallAndTypecheck(workspace, pm);
				await verifyUpdate(workspace, pm);
			});
		},
		600_000,
	);
});
