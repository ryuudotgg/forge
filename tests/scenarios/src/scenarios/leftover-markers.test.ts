import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { leftoverMarkers } from "@ryuugg/core";
import { builtins, templates } from "@ryuugg/generators";
import { describe, expect, it } from "vitest";
import { smokeConfigs } from "../smoke-configs";
import { createProject, withScenarioWorkspace } from "../utils/harness";

const skippedDirectories = new Set(["node_modules", ".git"]);

async function projectFiles(root: string): Promise<ReadonlyArray<string>> {
	const entries = await readdir(root, { withFileTypes: true });

	const nested = await Promise.all(
		entries.map(async (entry) => {
			const path = join(root, entry.name);
			if (entry.isDirectory())
				return skippedDirectories.has(entry.name) ? [] : projectFiles(path);

			return entry.isFile() ? [path] : [];
		}),
	);

	return nested.flat();
}

async function leftoversIn(projectRoot: string) {
	const files = await projectFiles(projectRoot);

	const found = await Promise.all(
		files.map(async (path) => ({
			file: relative(projectRoot, path),
			tokens: leftoverMarkers(
				await readFile(path, "utf-8"),
				builtins.recipes.literals,
			),
		})),
	);

	return { files, leftovers: found.filter(({ tokens }) => tokens.length > 0) };
}

function markerValues(names: ReadonlyArray<string>, value: string) {
	return Object.fromEntries(names.map((name) => [name, value]));
}

describe("leftover markers", () => {
	it("names every smoke config once", () => {
		const names = smokeConfigs.map(({ name }) => name);
		expect(new Set(names).size).toBe(names.length);
	});

	it.concurrent.for(smokeConfigs)(
		"leaves no marker in the $name project",
		{ timeout: 120_000 },
		async ({ name, config }, { expect }) => {
			await withScenarioWorkspace(
				`leftover-${name.replaceAll(" ", "-")}`,
				async (workspace) => {
					await createProject(workspace, config);

					const { files, leftovers } = await leftoversIn(workspace.projectRoot);

					expect(files.length, name).toBeGreaterThan(0);
					expect(leftovers, name).toEqual([]);
				},
			);
		},
	);

	it.for(builtins.recipes.recipes)(
		"renders $path with no marker beyond its literals",
		(recipe) => {
			const names = Object.keys(recipe.markers);
			const literals = new Set<string>(recipe.literals);
			for (const value of ["probe", ""]) {
				const rendered = templates.renderLoose(
					recipe,
					markerValues(names, value),
				);

				expect(
					leftoverMarkers(rendered, literals),
					`${recipe.path} with every marker set to "${value}"`,
				).toEqual([]);
			}
		},
	);
});
