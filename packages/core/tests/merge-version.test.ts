import { describe, expect, it } from "vitest";
import { threeWayMergeJson } from "../src/merge/json";
import type { MergeConflictResolution } from "../src/merge/types";
import {
	dependencyVersionPath,
	pnpmCatalogPath,
	ruleOnVersion,
} from "../src/merge/version";
import { threeWayMergeYaml } from "../src/merge/yaml";

interface Row {
	readonly name: string;
	readonly base: string;
	readonly project: string;
	readonly floor: string;
	readonly merged: string;
}

const rows: ReadonlyArray<Row> = [
	{
		name: "keeps a project version ahead of the floor",
		base: "16.3.8",
		project: "16.5.0",
		floor: "16.4.3",
		merged: "16.5.0",
	},
	{
		name: "raises an untouched version to the floor",
		base: "8.2.2",
		project: "8.2.2",
		floor: "8.3.5",
		merged: "8.3.5",
	},
	{
		name: "raises an untouched version across a major",
		base: "15.5.0",
		project: "15.5.0",
		floor: "16.4.3",
		merged: "16.4.3",
	},
	{
		name: "raises a version moved forward that the floor passed",
		base: "^24.0.0",
		project: "^24.3.0",
		floor: "^26.0.0",
		merged: "^26.0.0",
	},
	{
		name: "lowers an untouched version when Forge lowers it",
		base: "^19.3.1",
		project: "^19.3.1",
		floor: "19.3.0",
		merged: "19.3.0",
	},
	{
		name: "takes Forge's spelling of an untouched level version",
		base: "^2.6.4",
		project: "^2.6.4",
		floor: "2.6.4",
		merged: "2.6.4",
	},
	{
		name: "keeps a touched version level with the floor",
		base: "^19.2.5",
		project: "19.3.1",
		floor: "^19.3.1",
		merged: "19.3.1",
	},
];

const catalog = (version: string) => `catalog:\n  next: ${version}\n`;

const dependencies = (version: string) => ({
	dependencies: { next: version },
});

describe("version floor", () => {
	it.each(rows)("$name in a catalog", ({ base, project, floor, merged }) => {
		expect(
			threeWayMergeYaml(catalog(base), catalog(project), catalog(floor), {
				versionPaths: pnpmCatalogPath,
			}),
		).toEqual({ conflicts: [], merged: catalog(merged) });
	});

	it.each(rows)("$name inline", ({ base, project, floor, merged }) => {
		expect(
			threeWayMergeJson(
				dependencies(base),
				dependencies(project),
				dependencies(floor),
				{ versionPaths: dependencyVersionPath },
			),
		).toEqual({ conflicts: [], merged: dependencies(merged) });
	});

	it("keeps quoted and commented catalog values ahead of the floor", () => {
		const project = 'catalog:\n  next: "16.5.0" # held by ops\n';
		expect(
			threeWayMergeYaml(catalog("16.3.8"), project, catalog("16.4.3"), {
				versionPaths: pnpmCatalogPath,
			})?.merged,
		).toBe(project);
	});

	it("keeps a user comment when raising to the floor", () => {
		expect(
			threeWayMergeYaml(
				catalog("^24.0.0"),
				"catalog:\n  next: ^24.3.0 # renovate\n",
				catalog("^26.0.0"),
				{ versionPaths: pnpmCatalogPath },
			)?.merged,
		).toBe("catalog:\n  next: ^26.0.0 # renovate\n");
	});

	it.each([
		{ resolution: "user", vite: "8.1.0" },
		{ resolution: "forge", vite: "8.3.5" },
	] satisfies ReadonlyArray<{
		readonly resolution: MergeConflictResolution;
		readonly vite: string;
	}>)(
		"conflicts on a version the user lowered, resolved by $resolution",
		({ resolution, vite }) => {
			const workspace = (next: string, vite: string) =>
				`catalogs:\n  framework:\n    next: ${next}\n    vite: ${vite}\n`;

			const result = threeWayMergeYaml(
				workspace("16.3.8", "8.2.2"),
				workspace("16.5.0", "8.1.0"),
				workspace("16.4.3", "8.3.5"),
				{ resolution, versionPaths: pnpmCatalogPath },
			);

			expect(result?.conflictValues).toEqual([
				{
					base: "8.2.2",
					forge: "8.3.5",
					label: "catalogs.framework.vite",
					user: "8.1.0",
				},
			]);

			expect(result?.merged).toBe(workspace("16.5.0", vite));
		},
	);

	it.each([
		{ resolution: "user", vite: "8.1.0" },
		{ resolution: "forge", vite: "8.3.5" },
	] satisfies ReadonlyArray<{
		readonly resolution: MergeConflictResolution;
		readonly vite: string;
	}>)(
		"conflicts inline on a version the user lowered, resolved by $resolution",
		({ resolution, vite }) => {
			const manifest = (next: string, vite: string) => ({
				devDependencies: { vite },
				dependencies: { next },
			});

			expect(
				threeWayMergeJson(
					manifest("16.3.8", "8.2.2"),
					manifest("16.5.0", "8.1.0"),
					manifest("16.4.3", "8.3.5"),
					{ resolution, versionPaths: dependencyVersionPath },
				),
			).toEqual({
				conflicts: [["devDependencies", "vite"]],
				merged: manifest("16.5.0", vite),
			});
		},
	);

	it("conflicts when the user pinned a range the floor passed", () => {
		expect(
			threeWayMergeYaml(
				catalog("^8.2.2"),
				catalog("8.4.0"),
				catalog("^8.5.0"),
				{
					versionPaths: pnpmCatalogPath,
				},
			)?.conflicts,
		).toEqual(["catalog.next"]);
	});

	it.each(["1.0.0-rc.5-ab785fc", "016.5.0", "latest", "workspace:*"])(
		"keeps the per key rule for %s",
		(project) => {
			expect(
				threeWayMergeYaml(
					catalog("1.0.0"),
					catalog(project),
					catalog("2.0.0"),
					{
						versionPaths: pnpmCatalogPath,
					},
				)?.conflicts,
			).toEqual(["catalog.next"]);
		},
	);

	it("leaves versions outside the version paths to the per key rule", () => {
		expect(
			threeWayMergeYaml(catalog("16.3.8"), catalog("16.5.0"), catalog("16.4.3"))
				?.conflicts,
		).toEqual(["catalog.next"]);
	});
});

describe("version ruling", () => {
	it.each([
		["5.0.0-rc.0", "5.0.0-rc.1", "5.0.0-rc.0", "keep-project"],
		["1.0.0-alpha", "1.0.0-rc.1", "1.0.0-beta.2", "keep-project"],
		["1.0.0-alpha", "1.0.0-rc.1", "1.0.0-rc", "keep-project"],
		["1.0.0-alpha", "1.0.0-rc", "1.0.0-rc.1", "take-floor"],
		["1.0.0-alpha", "1.0.0-1", "1.0.0-rc", "per-key"],
		["1.0.0-rc.1", "1.0.0", "1.0.0-rc.2", "keep-project"],
		["1.0.0", "1.0.0-rc5", "0.9.0", "per-key"],
	])(
		"rules base %s, project %s, floor %s as %s",
		(base, project, floor, ruling) => {
			expect(ruleOnVersion(base, project, floor)).toBe(ruling);
		},
	);
});
