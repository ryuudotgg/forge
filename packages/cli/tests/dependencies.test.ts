import { describe, expect, it } from "vitest";
import {
	dependencyFingerprint,
	tracksDependencies,
} from "../src/utils/dependencies";

const changed = (path: string, before: string, after: string) =>
	dependencyFingerprint(path, before) !== dependencyFingerprint(path, after);

describe("dependency fingerprints", () => {
	it("tracks package.json files and the pnpm workspace file", () => {
		expect(tracksDependencies("apps/web/package.json")).toBe(true);
		expect(tracksDependencies("pnpm-workspace.yaml")).toBe(true);
		expect(tracksDependencies("turbo.json")).toBe(false);
	});

	it("changes with dependency entries, overrides and catalogs in package.json", () => {
		const base = {
			dependencies: { react: "^19.0.0" },
			scripts: { dev: "vite" },
			workspaces: { catalog: { react: "^19.0.0" }, packages: ["apps/*"] },
		};

		const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

		expect(
			changed(
				"package.json",
				json(base),
				json({ ...base, dependencies: { react: "^19.1.0" } }),
			),
		).toBe(true);

		expect(
			changed(
				"package.json",
				json(base),
				json({ ...base, devDependencies: { vitest: "5.0.0" } }),
			),
		).toBe(true);

		expect(
			changed(
				"package.json",
				json(base),
				json({
					...base,
					workspaces: { ...base.workspaces, catalog: { react: "^19.1.0" } },
				}),
			),
		).toBe(true);

		expect(
			changed(
				"package.json",
				json(base),
				json({ ...base, overrides: { esbuild: "0.25.0" } }),
			),
		).toBe(true);

		expect(
			changed(
				"package.json",
				json(base),
				json({ ...base, scripts: { dev: "vite --host" } }),
			),
		).toBe(false);

		expect(changed("package.json", json(base), JSON.stringify(base))).toBe(
			false,
		);
	});

	it("changes with catalog and override entries in pnpm-workspace.yaml", () => {
		const yaml = (react: string, extra = "") =>
			[
				"packages:",
				'  - "apps/*"',
				"",
				"catalog:",
				"  # UI",
				`  react: ${react}`,
				"",
				"catalogs:",
				"  next:",
				"    react: ^20.0.0",
				"",
				"allowBuilds:",
				`  esbuild: true${extra}`,
				"",
			].join("\n");

		expect(
			changed("pnpm-workspace.yaml", yaml("^19.0.0"), yaml("^19.1.0")),
		).toBe(true);

		expect(
			changed(
				"pnpm-workspace.yaml",
				yaml("^19.0.0"),
				`${yaml("^19.0.0")}overrides:\n  esbuild: 0.25.0\n`,
			),
		).toBe(true);

		expect(
			changed(
				"pnpm-workspace.yaml",
				yaml("^19.0.0"),
				yaml("^19.0.0 # pinned", "\n  sharp: true"),
			),
		).toBe(false);
	});

	it("ignores key order and empty sections, and reads every catalog spelling", () => {
		expect(
			changed(
				"package.json",
				'{"dependencies":{"a":"1","b":"2"}}',
				'{"dependencies":{"b":"2","a":"1"}}',
			),
		).toBe(false);

		expect(changed("package.json", "{}", '{"dependencies":{}}')).toBe(false);
		expect(changed("pnpm-workspace.yaml", "", "catalog: {}\n")).toBe(false);

		expect(
			changed(
				"pnpm-workspace.yaml",
				"catalog:\n# UI\n  react: ^19.0.0\n",
				"catalog:\n# UI\n  react: ^19.1.0\n",
			),
		).toBe(true);

		expect(
			changed(
				"pnpm-workspace.yaml",
				'"catalog":\n  react: 18.0.0\n',
				'"catalog":\n  react: 19.0.0\n',
			),
		).toBe(true);
	});

	it("reads workspace entries independently of order, nesting style and empty catalogs", () => {
		const fingerprint = (raw: string) =>
			dependencyFingerprint("pnpm-workspace.yaml", raw);

		expect(fingerprint("catalog:\n  a: 1\n  b: 2\n")).toBe(
			fingerprint("catalog:\n  b: 2\n  a: 1\n"),
		);

		expect(fingerprint("catalogs: {}\n")).toBe(
			fingerprint("catalogs:\n  tools: {}\n"),
		);

		expect(fingerprint("overrides: {react: 18.0.0}\n")).toBe(
			fingerprint("overrides:\n  react: 18.0.0\n"),
		);

		expect(fingerprint("packages: []\noverrides: {react: 18.0.0}\n")).not.toBe(
			fingerprint("packages: []\n"),
		);

		expect(fingerprint('catalog:\n  react: "^19 #x"\n')).not.toBe(
			fingerprint('catalog:\n  react: "^19 #y"\n'),
		);
	});

	it("keeps versions holding colons or nested maps in flow mappings", () => {
		const fingerprint = (raw: string) =>
			dependencyFingerprint("pnpm-workspace.yaml", raw);

		expect(fingerprint('overrides: {foo: "npm:bar@1.0.0"}\n')).not.toBe(
			fingerprint('overrides: {foo: "npm:bar@2.0.0"}\n'),
		);

		expect(fingerprint("catalogs: {tools: {react: 18.0.0}}\n")).not.toBe(
			fingerprint("catalogs: {tools: {react: 19.0.0}}\n"),
		);
	});
});
