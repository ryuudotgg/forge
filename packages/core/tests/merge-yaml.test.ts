import { describe, expect, it } from "vitest";
import { threeWayMergeYaml } from "../src/merge/yaml";

const catalogs =
	"catalogs:\n  framework:\n    next: 16.4.3\n    react: ^19.2.5\n\n  tooling:\n    vitest: ^5.0.0\n";

describe("three way yaml merge", () => {
	it("adds a Forge group after the group it follows in Forge's render", () => {
		const base =
			"catalog:\n  # Build\n  tsdown: 0.1.0\n\n  # Lint\n  oxlint: 1.0.0\n";

		const current =
			"catalog:\n  # Build\n  tsdown: 0.1.0\n\n  # Lint\n  oxlint: 1.0.0\n\n  # Utilities\n  left-pad: 1.3.0\n";

		const incoming =
			"catalog:\n  # Build\n  tsdown: 0.1.0\n\n  # Testing\n  vitest: 3.1.0\n\n  # Lint\n  oxlint: 1.0.0\n";

		expect(threeWayMergeYaml(base, current, incoming)).toEqual({
			conflicts: [],
			merged:
				"catalog:\n  # Build\n  tsdown: 0.1.0\n\n  # Testing\n  vitest: 3.1.0\n\n  # Lint\n  oxlint: 1.0.0\n\n  # Utilities\n  left-pad: 1.3.0\n",
		});
	});

	it("drops a group Forge removed along with its header", () => {
		const base =
			"catalog:\n  # Build\n  tsdown: 0.1.0\n\n  # Testing\n  vitest: 3.0.0\n";

		const current = `${base}  # pinned for docs\n  left-pad: 1.3.0\n`;
		const incoming = "catalog:\n  # Build\n  tsdown: 0.1.0\n";

		expect(threeWayMergeYaml(base, current, incoming)?.merged).toBe(
			"catalog:\n  # Build\n  tsdown: 0.1.0\n\n  # pinned for docs\n  left-pad: 1.3.0\n",
		);
	});

	it("keeps user top level keys and comments while Forge adds a block", () => {
		const base = "packages:\n  - apps/*\n";
		const current =
			"# Workspace layout\npackages:\n  - apps/*\n\nnodeLinker: hoisted\n";

		const incoming = "packages:\n  - apps/*\n\noverrides:\n  vite: ^7.0.0\n";

		expect(threeWayMergeYaml(base, current, incoming)?.merged).toBe(
			"# Workspace layout\npackages:\n  - apps/*\n\noverrides:\n  vite: ^7.0.0\n\nnodeLinker: hoisted\n",
		);
	});

	it("treats quoted and bare keys and items as the same identity", () => {
		const base = 'packages:\n  - "apps/*"\ncatalog:\n  "@types/node": 22.0.0\n';
		const current =
			"packages:\n  - apps/*\ncatalog:\n  '@types/node': 22.0.0\n";

		const incoming =
			'packages:\n  - "apps/*"\ncatalog:\n  "@types/node": 24.0.0\n';

		expect(threeWayMergeYaml(base, current, incoming)?.merged).toBe(
			'packages:\n  - apps/*\ncatalog:\n  "@types/node": 24.0.0\n',
		);
	});

	it("reports a conflict per key with its values and honours resolutions", () => {
		const base = 'catalog:\n  "@types/node": 22.0.0\n  vite: 7.0.0\n';
		const current = 'catalog:\n  "@types/node": 22.1.0\n  vite: 7.0.1\n';
		const incoming = 'catalog:\n  "@types/node": 24.0.0\n  vite: 7.1.0\n';

		expect(threeWayMergeYaml(base, current, incoming)).toMatchObject({
			conflicts: ['catalog["@types/node"]', "catalog.vite"],
			conflictValues: [
				{
					base: "22.0.0",
					forge: "24.0.0",
					label: 'catalog["@types/node"]',
					user: "22.1.0",
				},
				{ base: "7.0.0", forge: "7.1.0", label: "catalog.vite", user: "7.0.1" },
			],
		});

		expect(
			threeWayMergeYaml(base, current, incoming, {
				resolution: "forge",
				resolveConflict: (label) =>
					label === "catalog.vite" ? "user" : undefined,
			})?.merged,
		).toBe('catalog:\n  "@types/node": 24.0.0\n  vite: 7.0.1\n');
	});

	it("conflicts when the user deletes an entry Forge changed", () => {
		const base = "catalog:\n  vite: 7.0.0\n  zod: 4.0.0\n";
		const current = "catalog:\n  zod: 4.0.0\n";
		const incoming = "catalog:\n  vite: 7.1.0\n  zod: 4.0.0\n";

		expect(threeWayMergeYaml(base, current, incoming)?.conflictValues).toEqual([
			{ base: "7.0.0", forge: "7.1.0", label: "catalog.vite" },
		]);

		expect(
			threeWayMergeYaml(base, current, incoming, { resolution: "user" })
				?.merged,
		).toBe(current);
	});

	it("merges a key both sides changed inside a named catalog as one conflict", () => {
		const current = catalogs.replace("^5.0.0", "^5.0.1");
		const incoming = catalogs.replace("^5.0.0", "^5.1.0");

		expect(threeWayMergeYaml(catalogs, current, catalogs)?.merged).toBe(
			current,
		);

		expect(threeWayMergeYaml(catalogs, current, incoming)).toMatchObject({
			conflicts: ["catalogs.tooling.vitest"],
			conflictValues: [
				{
					base: "^5.0.0",
					forge: "^5.1.0",
					label: "catalogs.tooling.vitest",
					user: "^5.0.1",
				},
			],
		});

		expect(
			threeWayMergeYaml(catalogs, current, incoming, { resolution: "user" })
				?.merged,
		).toBe(current);

		expect(
			threeWayMergeYaml(catalogs, current, incoming, { resolution: "forge" })
				?.merged,
		).toBe(incoming);
	});

	it("keeps a user entry in one named catalog while Forge bumps another", () => {
		expect(
			threeWayMergeYaml(
				catalogs,
				`${catalogs}    oxlint: 1.0.0\n`,
				catalogs.replace("16.4.3", "16.5.0"),
			),
		).toEqual({
			conflicts: [],
			merged:
				"catalogs:\n  framework:\n    next: 16.5.0\n    react: ^19.2.5\n\n  tooling:\n    vitest: ^5.0.0\n    oxlint: 1.0.0\n",
		});
	});

	it("removes a named catalog entry the user left alone", () => {
		expect(
			threeWayMergeYaml(
				catalogs,
				catalogs,
				catalogs.replace("    react: ^19.2.5\n", ""),
			)?.merged,
		).toBe(
			"catalogs:\n  framework:\n    next: 16.4.3\n\n  tooling:\n    vitest: ^5.0.0\n",
		);
	});

	it("drops a named catalog once Forge removes its last entry", () => {
		expect(
			threeWayMergeYaml(
				catalogs,
				catalogs,
				"catalogs:\n  framework:\n    next: 16.4.3\n    react: ^19.2.5\n",
			)?.merged,
		).toBe("catalogs:\n  framework:\n    next: 16.4.3\n    react: ^19.2.5\n");
	});

	it("keeps a user comment inside a named catalog", () => {
		const current = catalogs.replace(
			"    react:",
			"    # pinned for docs\n    react:",
		);

		expect(
			threeWayMergeYaml(
				catalogs,
				current,
				catalogs.replace("^19.2.5", "^19.3.0"),
			)?.merged,
		).toBe(current.replace("^19.2.5", "^19.3.0"));
	});

	it("keeps a named catalog the user added through Forge's changes", () => {
		const legacy = "\n  legacy:\n    react: ^18.3.1\n";

		expect(
			threeWayMergeYaml(
				catalogs,
				`${catalogs}${legacy}`,
				catalogs.replace("16.4.3", "16.5.0"),
			)?.merged,
		).toBe(`${catalogs.replace("16.4.3", "16.5.0")}${legacy}`);
	});

	it("inserts a named catalog Forge added at the file's indentation", () => {
		const testing = "\n  testing:\n    playwright: ^1.50.0\n";
		const incoming = `${catalogs}${testing}`;

		expect(threeWayMergeYaml(catalogs, catalogs, incoming)?.merged).toBe(
			incoming,
		);

		const wide = catalogs.replaceAll("  ", "    ");
		expect(threeWayMergeYaml(catalogs, wide, incoming)?.merged).toBe(
			`${wide}${testing.replaceAll("  ", "    ")}`,
		);
	});

	it("shifts every line of an unparsed block Forge added, blank ones too", () => {
		const base = "settings:\n  existing:\n    x: 1\n";

		expect(
			threeWayMergeYaml(
				base,
				base,
				"settings:\n    existing:\n        x: 1\n    added:\n        note: |-\n          \n          x\n",
			)?.merged,
		).toBe(`${base}  added:\n      note: |-\n        \n        x\n`);
	});

	it("compares a named catalog the user turned into a scalar as one value", () => {
		expect(
			threeWayMergeYaml(
				catalogs,
				catalogs.replace("  tooling:\n    vitest: ^5.0.0\n", "  tooling: {}\n"),
				catalogs.replace("^5.0.0", "^5.1.0"),
			)?.conflictValues,
		).toEqual([
			{
				base: "tooling:\n  vitest: ^5.0.0",
				forge: "tooling:\n  vitest: ^5.1.0",
				label: "catalogs.tooling",
				user: "tooling: {}",
			},
		]);
	});

	it("returns undefined for a document it cannot split into keyed blocks", () => {
		const base = "catalog:\n  vite: 7.0.0\n";

		expect(threeWayMergeYaml(base, "- vite\n", base)).toBeUndefined();
		expect(
			threeWayMergeYaml(base, "catalog:\n  vite: 7.0.0\ncatalog:\n", base),
		).toBeUndefined();
	});

	it("restores an entry the user deleted when Forge's side wins", () => {
		const base = "catalog:\n  vite: 7.0.0\n  zod: 4.0.0\n";
		const current = "catalog:\n  zod: 4.0.0\n";
		const incoming = "catalog:\n  vite: 7.1.0\n  zod: 4.0.0\n";

		expect(
			threeWayMergeYaml(base, current, incoming, { resolution: "forge" })
				?.merged,
		).toBe(incoming);

		expect(
			threeWayMergeYaml(
				"overrides:\n  vite: 7.0.0\n",
				"",
				"overrides:\n  vite: 7.1.0\n",
				{ resolution: "forge" },
			)?.merged,
		).toBe("overrides:\n  vite: 7.1.0\n");
	});

	it("keeps a removed Forge header while a user entry still sits under it", () => {
		const base = "catalog:\n  # Utilities\n  dayjs: 1.0.0\n";
		const current =
			"catalog:\n  # Utilities\n  dayjs: 1.0.0\n  left-pad: 1.3.0\n";

		expect(threeWayMergeYaml(base, current, "catalog:\n")?.merged).toBe(
			"catalog:\n  # Utilities\n  left-pad: 1.3.0\n",
		);
	});

	it("keeps a column zero comment inside the block it introduces", () => {
		const base = "catalog:\n  vite: 7.0.0\n";
		const current =
			"catalog:\n  vite: 7.0.0\n\n# Utilities\n  left-pad: 1.3.0\n";

		expect(
			threeWayMergeYaml(
				base,
				current,
				"catalog:\n  vite: 7.1.0\n\noverrides:\n  vite: 7.1.0\n",
			)?.merged,
		).toBe(
			"catalog:\n  vite: 7.1.0\n\n# Utilities\n  left-pad: 1.3.0\n\noverrides:\n  vite: 7.1.0\n",
		);
	});

	it("ignores CRLF, requoting and trailing comments when comparing values", () => {
		const base = 'overrides:\n  vite: "^7.0.0"\n  zod: 4.0.0\n';
		const current =
			"overrides:\r\n  vite: ^7.0.0 # pinned\r\n  zod: '4.0.0'\r\n";

		const incoming = 'overrides:\n  vite: "^7.0.0"\n  zod: 4.1.0\n';

		expect(threeWayMergeYaml(base, current, incoming)).toEqual({
			conflicts: [],
			merged: "overrides:\n  vite: ^7.0.0 # pinned\n  zod: 4.1.0\n",
		});
	});

	it("keeps a user's inline comment when Forge bumps the value", () => {
		expect(
			threeWayMergeYaml(
				"catalog:\n  vite: 7.0.0\n",
				"catalog:\n  vite: 7.0.0 # required by docs\n",
				"catalog:\n  vite: 7.1.0\n",
			)?.merged,
		).toBe("catalog:\n  vite: 7.1.0 # required by docs\n");
	});

	it("treats a hash inside quotes as part of the value", () => {
		const base = 'packages:\n  - "apps/foo # first"\n';

		expect(
			threeWayMergeYaml(
				base,
				'packages:\n  - "apps/foo # second"\n',
				"packages:\n",
			)?.merged,
		).toBe('packages:\n  - "apps/foo # second"\n');
	});

	it("leaves the user's blank lines alone when nothing was removed", () => {
		const base = "packages:\n  - apps/*\n\ncatalog:\n  vite: 7.0.0\n";
		const current =
			"packages:\n  - apps/*\n\n\n\ncatalog:\n  vite: 7.0.0\n\n\n  left-pad: 1.3.0\n";

		expect(threeWayMergeYaml(base, current, base)?.merged).toBe(current);
	});

	it("adds no Forge header whose entries the merge does not insert", () => {
		const base = "catalog:\n  # Utilities\n  zod: 4.0.0\n\n  # Lint\n  b: 1\n";
		const current = `${base}  left-pad: 1.3.0\n`;
		const incoming =
			"catalog:\n  # Validation\n  zod: 4.0.0\n\n  # Linting\n  b: 1\n";

		expect(threeWayMergeYaml(base, current, incoming)?.merged).toBe(current);
	});

	it("puts a new Forge group after user entries appended to the group before", () => {
		const base = "catalog:\n  # Build\n  a: 1\n\n  # Lint\n  b: 1\n";
		const current =
			"catalog:\n  # Build\n  a: 1\n  mine: 1\n\n  # Lint\n  b: 1\n";

		const incoming =
			"catalog:\n  # Build\n  a: 1\n\n  # Testing\n  c: 1\n\n  # Lint\n  b: 1\n";

		expect(threeWayMergeYaml(base, current, incoming)?.merged).toBe(
			"catalog:\n  # Build\n  a: 1\n  mine: 1\n\n  # Testing\n  c: 1\n\n  # Lint\n  b: 1\n",
		);
	});

	it("adds Forge only entries without asking when no base was stored", () => {
		const result = threeWayMergeYaml(
			"",
			"catalog:\n  react: 19.0.0\n  left-pad: 1.3.0\n",
			"catalog:\n  # Framework\n  react: 19.1.0\n\n  # Testing\n  vitest: 5.0.0\n",
			{ resolution: "user", syntheticBase: true },
		);

		expect(result?.conflicts).toEqual(["catalog.react", 'catalog["left-pad"]']);
		expect(result?.merged).toBe(
			"catalog:\n  react: 19.0.0\n  left-pad: 1.3.0\n\n  # Testing\n  vitest: 5.0.0\n",
		);
	});

	it("adds a Forge top level comment only with the block it introduces", () => {
		const base = "packages:\n  - apps/*\n";

		expect(
			threeWayMergeYaml(
				base,
				"packages:\n  - apps/*\n  - docs/*\n",
				"packages:\n  - apps/*\n\n# Pinned transitive versions\noverrides:\n  vite: 7.1.0\n\n# Trailing note\n",
			)?.merged,
		).toBe(
			"packages:\n  - apps/*\n  - docs/*\n\n# Pinned transitive versions\noverrides:\n  vite: 7.1.0\n",
		);
	});

	it("skips a standalone Forge comment that heads no new entry", () => {
		const base = "catalog:\n  vite: 7.0.0\n";
		const current = "catalog:\n  vite: 7.0.0\n  left-pad: 1.3.0\n";

		expect(
			threeWayMergeYaml(
				base,
				current,
				"catalog:\n  # Bundler\n\n  vite: 7.0.0\n",
			)?.merged,
		).toBe(current);
	});

	it("leaves one blank line where a removed Forge group sat", () => {
		const base = "catalog:\n  # A\n  a: 1\n\n  # B\n  b: 1\n\n  # C\n  c: 1\n";

		expect(
			threeWayMergeYaml(
				base,
				`${base}  mine: 1\n`,
				"catalog:\n  # A\n  a: 1\n\n  # C\n  c: 1\n",
			)?.merged,
		).toBe("catalog:\n  # A\n  a: 1\n\n  # C\n  c: 1\n  mine: 1\n");
	});

	it("drops a block Forge stopped rendering when the user left its entries alone", () => {
		const base = "packages:\n  - apps/*\noverrides:\n  vite: 7.0.0\nfoo:\n";

		expect(
			threeWayMergeYaml(base, base, "packages:\n  - apps/*\n")?.merged,
		).toBe("packages:\n  - apps/*\n");
	});

	it("asks about an empty block only the user has when no base was stored", () => {
		expect(
			threeWayMergeYaml(
				"",
				"packages:\n  - apps/*\nfoo:\n",
				"packages:\n  - apps/*\n",
				{ syntheticBase: true },
			)?.conflictValues,
		).toEqual([{ label: "foo", user: "foo:" }]);
	});

	it("merges a block indented by four spaces key by key", () => {
		const base = "catalog:\n    vite: 7.0.0\n";

		expect(
			threeWayMergeYaml(
				base,
				"catalog:\n    vite: 7.0.0\n    left-pad: 1.3.0\n",
				"catalog:\n  vite: 7.1.0\n",
			),
		).toEqual({
			conflicts: [],
			merged: "catalog:\n    vite: 7.1.0\n    left-pad: 1.3.0\n",
		});
	});

	it("compares a block with an escaped quoted key as one value", () => {
		const base = "catalog:\n  vite: 7.0.0\n";

		expect(
			threeWayMergeYaml(
				base,
				'catalog:\n  "\\u0076ite": 7.0.0\n  left-pad: 1.3.0\n',
				"catalog:\n  vite: 7.1.0\n",
			)?.conflicts,
		).toEqual(["catalog"]);

		expect(
			threeWayMergeYaml(
				"packages:\n  - apps/*\n",
				'packages:\n  - "apps\\/*"\n',
				"packages:\n  - apps/*\n  - tooling/*\n",
			)?.conflicts,
		).toEqual(["packages"]);
	});

	it("compares a block with a duplicate key or mixed entries as one value", () => {
		const base = "catalog:\n  vite: 7.0.0\n";
		const incoming = "catalog:\n  vite: 7.1.0\n";

		expect(
			threeWayMergeYaml(
				base,
				"catalog:\n  vite: 7.0.0\n  vite: 7.0.1\n",
				incoming,
			)?.conflicts,
		).toEqual(["catalog"]);

		expect(
			threeWayMergeYaml(base, "catalog:\n  vite: 7.0.0\n  - extra\n", incoming)
				?.conflicts,
		).toEqual(["catalog"]);
	});

	it("compares a block with mixed indentation as one value", () => {
		expect(
			threeWayMergeYaml(
				"catalog:\n  vite: 7.0.0\n",
				"catalog:\n  vite: 7.0.0\n    left-pad: 1.3.0\n",
				"catalog:\n  vite: 7.1.0\n",
			)?.conflicts,
		).toEqual(["catalog"]);
	});

	it("accepts sequence items at column zero under their key", () => {
		const base = 'packages:\n  - "apps/*"\n';

		expect(
			threeWayMergeYaml(
				base,
				"packages:\n- apps/*\n- docs/*\n",
				'packages:\n  - "apps/*"\n  - "tooling/*"\n',
			)?.merged,
		).toBe('packages:\n- apps/*\n- "tooling/*"\n- docs/*\n');
	});

	it("keeps a commented line inside a block scalar when Forge adds a sibling", () => {
		const base =
			"settings:\n  custom:\n    note: |-\n      first\n  trailing: 1\n";

		const current = base.replace("  trailing:", "      # literal\n  trailing:");
		const incoming = base.replace("  trailing:", "  added: 2\n  trailing:");

		const result = threeWayMergeYaml(base, current, incoming);

		expect(result?.conflicts).toEqual([]);
		expect(result?.merged).toContain(
			"    note: |-\n      first\n      # literal\n  added: 2\n",
		);
	});

	it("keeps a user comment in a named catalog after Forge removes its last entry", () => {
		const base = "catalogs:\n  tooling:\n    vitest: ^5.0.0\n";
		const current =
			"catalogs:\n  tooling:\n    # pinned for CI\n    vitest: ^5.0.0\n";

		const incoming = "packages:\n  - apps/*\n";

		const result = threeWayMergeYaml(base, current, incoming);

		expect(result?.merged).toContain("    # pinned for CI\n");
		expect(result?.merged).not.toContain("vitest");
	});

	it("keeps a commented line at the end of a block scalar when Forge adds a key", () => {
		const base = "note: |-\n  first\n";
		const current = `${base}  # literal\n`;
		const result = threeWayMergeYaml(base, current, `${base}added: 2\n`);

		expect(result?.conflicts).toEqual([]);
		expect(result?.merged).toBe("note: |-\n  first\n  # literal\nadded: 2\n");
	});

	it("keeps a named catalog whose header carries a user comment", () => {
		const base = "catalogs:\n  tooling:\n    vitest: ^5.0.0\n";
		const current = base.replace("tooling:", "tooling: # used by CI");
		const result = threeWayMergeYaml(base, current, "packages:\n  - apps/*\n");

		expect(result?.merged).toContain("  tooling: # used by CI");
		expect(result?.merged).not.toContain("vitest");
	});
});
