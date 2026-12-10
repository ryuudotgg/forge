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
	readJson,
	type ScenarioProject,
	tryRunForge,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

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

function versionPattern(path: string, name: string): RegExp {
	return path.endsWith(".yaml")
		? new RegExp(`^(\\s+"?${name}"?:\\s*)(\\S+)`, "m")
		: new RegExp(`("${name}":\\s*")([^"]+)`);
}

function readVersion(content: string, path: string, name: string): string {
	const version = versionPattern(path, name).exec(content)?.[2];
	if (version === undefined) throw new Error(`Missing Version: ${name}`);
	return version;
}

function withVersion(
	content: string,
	path: string,
	name: string,
	version: string,
): string {
	return content.replace(versionPattern(path, name), `$1${version}`);
}

function major(version: string): number {
	return Number(/\d+/.exec(version)?.[0]);
}

async function setVersions(
	workspace: ScenarioProject,
	layout: Layout,
	versions: Readonly<
		Record<"next" | "vite", { base: string; project: string }>
	>,
) {
	const lockPath = join(workspace.projectRoot, ".forge/lock.json");
	let lock = Schema.decodeUnknownSync(LockfileSchema)(
		await readJson<unknown>(lockPath),
	);

	for (const name of packages) {
		const path = layout[name];
		const { base, project } = versions[name];
		const [id, artifact] =
			Object.entries(lock.artifacts).find(([, entry]) => entry.path === path) ??
			[];

		if (id === undefined || artifact?.base === undefined)
			throw new Error(`Missing Base: ${path}`);

		const basePath = join(workspace.projectRoot, ".forge/bases");
		const oldBase = await readFile(join(basePath, artifact.base.hash), "utf-8");
		const newBase = withVersion(oldBase, path, name, base);
		const hash = createHash("sha256").update(newBase).digest("hex");

		await writeFile(join(basePath, hash), newBase);
		lock = {
			artifacts: {
				...lock.artifacts,
				[id]: { ...artifact, base: { ...artifact.base, hash }, hash },
			},
		};

		const filePath = join(workspace.projectRoot, path);
		const current = await readFile(filePath, "utf-8");
		await writeFile(filePath, withVersion(current, path, name, project));
	}

	await writeJson(lockPath, Schema.encodeSync(LockfileSchema)(lock));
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
					const refused = await update(workspace, []);
					expect(refused.exitCode).toBe(1);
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
