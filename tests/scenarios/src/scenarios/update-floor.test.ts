import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	commitFixture,
	createProject,
	expectRun,
	projectTree,
	type ScenarioProject,
	tryRunForge,
	withScenarioWorkspace,
} from "../utils/harness";
import {
	type PlantedVersion,
	plantVersion,
	readVersion,
} from "../utils/versions";

interface Layout {
	readonly packageManager: "pnpm" | "npm";
	readonly next: string;
	readonly vite: string;
}

const packages: ReadonlyArray<"next" | "vite"> = ["next", "vite"];

const layouts: ReadonlyArray<Layout> = [
	{
		packageManager: "pnpm",
		next: "pnpm-workspace.yaml",
		vite: "pnpm-workspace.yaml",
	},
	{
		packageManager: "npm",
		next: "apps/site/package.json",
		vite: "apps/web/package.json",
	},
];

function major(version: string): number {
	return Number(/\d+/.exec(version)?.[0]);
}

async function setVersions(
	workspace: ScenarioProject,
	layout: Layout,
	versions: Readonly<Record<"next" | "vite", PlantedVersion>>,
) {
	for (const name of packages)
		await plantVersion(workspace, layout[name], name, versions[name]);
}

async function update(workspace: ScenarioProject, flags: string[]) {
	return await tryRunForge(workspace.projectRoot, ["update", ...flags], {
		workspaceRoot: workspace.workspaceRoot,
	});
}

async function versionsIn(workspace: ScenarioProject, layout: Layout) {
	const read = async (name: "next" | "vite") =>
		readVersion(
			await readFile(join(workspace.projectRoot, layout[name]), "utf-8"),
			layout[name],
			name,
		);

	return { next: await read("next"), vite: await read("vite") };
}

describe("update version floor", () => {
	it.each(layouts)(
		"never lowers an ahead version with $packageManager",
		async (layout) => {
			await withScenarioWorkspace(
				`update-floor-${layout.packageManager}`,
				async (workspace) => {
					await createProject(workspace, {
						packageManager: layout.packageManager,
						orm: layout.packageManager === "pnpm" ? "drizzle" : undefined,
						web: "tanstack-router",
						webApps: [{ name: "site", framework: "nextjs" }],
					});

					const floor = await versionsIn(workspace, layout);
					const nextMajor = major(floor.next);
					const viteMajor = major(floor.vite);

					const ahead = `${nextMajor}.${Number(floor.next.split(".")[1]) + 1}.0`;
					const olderNext = `${nextMajor - 1}.0.0`;
					const olderVite = `${viteMajor}.0.0`;

					await expectRun(workspace, "git", ["init", "-q"]);
					await commitFixture(workspace);

					await setVersions(workspace, layout, {
						next: { base: olderNext, project: ahead },
						vite: { base: olderVite, project: olderVite },
					});

					const raised = await update(workspace, []);
					expect(raised.exitCode, raised.stdout + raised.stderr).toBe(0);
					expect(await versionsIn(workspace, layout)).toEqual({
						next: ahead,
						vite: floor.vite,
					});

					await expectRun(workspace, "git", ["reset", "-q", "--hard"]);
					await expectRun(workspace, "git", ["clean", "-qfd"]);

					const lowered = `${viteMajor - 1}.0.0`;
					const touched = {
						next: { base: olderNext, project: olderNext },
						vite: { base: `${viteMajor - 1}.1.0`, project: lowered },
					};

					await setVersions(workspace, layout, touched);

					if (layout.packageManager === "pnpm") {
						await rm(join(workspace.projectRoot, ".env"));
						const before = await projectTree(workspace.projectRoot);
						const check = await update(workspace, ["--check", "--json"]);
						expect(check.exitCode, check.stderr).toBe(2);
						expect(JSON.parse(check.stdout)).toMatchObject({
							status: "refused",
							conflicts: [
								{
									path: layout.vite,
									key: "catalog.vite",
									base: touched.vite.base,
									user: lowered,
									forge: floor.vite,
								},
							],
						});

						expect(await projectTree(workspace.projectRoot)).toEqual(before);
					}

					const refused = await update(workspace, []);
					expect(refused.exitCode).toBe(2);
					expect(refused.stdout + refused.stderr).toContain(
						`base was "${viteMajor - 1}.1.0", user has "${lowered}", and forge wants "${floor.vite}"`,
					);

					expect(refused.stdout + refused.stderr).not.toMatch(/-> \S*\bnext\b/);

					for (const [flag, vite] of [
						["--keep-user", lowered],
						["--accept-forge", floor.vite],
					] satisfies ReadonlyArray<[string, string]>) {
						await expectRun(workspace, "git", ["reset", "-q", "--hard"]);
						await expectRun(workspace, "git", ["clean", "-qfd"]);
						await setVersions(workspace, layout, touched);

						const resolved = await update(workspace, [flag]);
						expect(resolved.exitCode, resolved.stdout + resolved.stderr).toBe(
							0,
						);

						expect(await versionsIn(workspace, layout)).toEqual({
							next: floor.next,
							vite,
						});
					}
				},
			);
		},
		240_000,
	);
});
