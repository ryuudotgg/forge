import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	createProject,
	projectTree,
	readJson,
	type ScenarioProject,
	tryRunForge,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const acme = {
	platforms: ["web"],
	web: "nextjs",
	style: "tailwind",
	addons: ["vitest"],
};

async function forgeWithoutWrites(
	workspace: ScenarioProject,
	args: ReadonlyArray<string>,
) {
	const before = await projectTree(workspace.projectRoot);
	const result = await tryRunForge(workspace.projectRoot, args, {
		workspaceRoot: workspace.workspaceRoot,
	});

	expect(await projectTree(workspace.projectRoot)).toEqual(before);
	return { exitCode: result.exitCode, output: result.stdout + result.stderr };
}

async function editTranspilePackages(projectRoot: string) {
	const path = join(projectRoot, "apps/web/next.config.ts");
	const source = await readFile(path, "utf-8");
	const edited = source.replace(
		'transpilePackages: ["@acme/ui"]',
		'transpilePackages: ["@acme/ui", "@acme/extra"]',
	);

	expect(edited).not.toBe(source);
	await writeFile(path, edited);
}

async function pinDatabaseDependency(projectRoot: string) {
	const path = join(projectRoot, "apps/web/package.json");
	const manifest = await readJson<{ dependencies: Record<string, string> }>(
		path,
	);

	manifest.dependencies["@acme/db"] = "1.0.0";
	await writeJson(path, manifest);
}

describe("preview and exit status", () => {
	it("previews add, remove and update without writing", async () => {
		await withScenarioWorkspace("preview-lists", async (workspace) => {
			await createProject(workspace, acme);

			const added = await forgeWithoutWrites(workspace, [
				"add",
				"drizzle",
				"--dry-run",
			]);

			expect(added.exitCode, added.output).toBe(0);
			expect(added.output).toContain("It would write:");
			expect(added.output).toContain("packages/db/package.json");
			expect(added.output).toContain("Nothing was written.");

			const removed = await forgeWithoutWrites(workspace, [
				"remove",
				"vitest",
				"--dry-run",
			]);

			expect(removed.exitCode, removed.output).toBe(0);
			expect(removed.output).toContain("It would remove:");
			expect(removed.output).toContain("apps/web/vitest.config.ts");

			const updated = await forgeWithoutWrites(workspace, [
				"update",
				"--dry-run",
			]);

			expect(updated.exitCode, updated.output).toBe(0);
			expect(updated.output).toContain(
				"forge update wouldn't change any of your files.",
			);
		});
	});

	it("exits 2 when an edit stops add, in a preview and a real run", async () => {
		await withScenarioWorkspace("preview-edited", async (workspace) => {
			await createProject(workspace, acme);
			await editTranspilePackages(workspace.projectRoot);

			for (const args of [
				["add", "drizzle", "--dry-run"],
				["add", "drizzle"],
			]) {
				const result = await forgeWithoutWrites(workspace, args);
				expect(result.exitCode, result.output).toBe(2);
				expect(result.output).toContain("apps/web/next.config.ts");
				expect(result.output).toContain("--keep-user");
			}

			const unknown = await forgeWithoutWrites(workspace, [
				"add",
				"no-such-addon",
			]);

			expect(unknown.exitCode, unknown.output).toBe(1);
		});
	});

	it("prints a conflict's three values and exits 2", async () => {
		await withScenarioWorkspace("preview-conflict", async (workspace) => {
			await createProject(workspace, acme);
			await pinDatabaseDependency(workspace.projectRoot);

			const result = await forgeWithoutWrites(workspace, [
				"add",
				"drizzle",
				"--dry-run",
			]);

			expect(result.exitCode, result.output).toBe(2);
			expect(result.output).toContain(
				'apps/web/package.json -> dependencies["@acme/db"]: base was missing, user has "1.0.0", and forge wants "workspace:*".',
			);
		});
	});

	it("checks whether an update would change the project", async () => {
		await withScenarioWorkspace("preview-check", async (workspace) => {
			await createProject(workspace, acme);

			const current = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
			]);

			expect(current.exitCode, current.output).toBe(0);
			expect(current.output).toContain("This project is up to date.");

			const both = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
				"--dry-run",
			]);

			expect(both.exitCode, both.output).toBe(1);

			await rm(join(workspace.projectRoot, "apps/web/vitest.config.ts"));
			const stale = await forgeWithoutWrites(workspace, ["update", "--check"]);
			expect(stale.exitCode, stale.output).toBe(2);
			expect(stale.output).toContain("forge update would make 1 change.");
			expect(stale.output).toContain("apps/web/vitest.config.ts");

			const kept = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
				"--keep-user",
			]);

			expect(kept.exitCode, kept.output).toBe(2);
			expect(kept.output).toContain(
				"Run forge update --keep-user to apply it.",
			);
		});
	});

	it("refuses to preview a linter switch", async () => {
		await withScenarioWorkspace("preview-switch", async (workspace) => {
			await createProject(workspace, { ...acme, linter: "biome" });

			const result = await forgeWithoutWrites(workspace, [
				"add",
				"oxc",
				"--dry-run",
			]);

			expect(result.exitCode, result.output).toBe(1);
			expect(result.output).toContain("can't preview it");
		});
	});
});
