import {
	type AddonDefinition,
	CommandProbe,
	CommandProbeError,
	type Contribution,
	defineFramework,
	ForgeError,
	type FrameworkDefinition,
	type ManagedSurfaceName,
	runtimes,
	type WorkspaceCatalogEntry,
} from "@ryuugg/core";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import type { ResolvedForgeConfig } from "../src";
import { resolveForgeConfig } from "../src";
import { expoFramework } from "../src/frameworks/expo";
import { nextjsFramework } from "../src/frameworks/nextjs";
import {
	bun,
	type ForgeConfig,
	pnpm,
	probeWorkspaceCommandVersions,
	root,
	yarn,
} from "../src/index";
import { versions } from "../src/versions";
import { readPnpmCatalog } from "../src/workspace/pnpm-workspace-file";
import { plannedProject, replannedProject } from "./planner-harness";

const commandVersions: Record<string, string> = {
	node: "22.11.0",
	npm: "11.0.0",
	pnpm: "10.12.1",
};

const probeLayer = Layer.succeed(
	CommandProbe,
	CommandProbe.of({
		readVersion: (command: string) => {
			const version = commandVersions[command];
			return version === undefined
				? Effect.fail(
						new CommandProbeError({
							command,
							reason: "probe-failed",
							detail: "not found",
						}),
					)
				: Effect.succeed(version);
		},
	}),
);

const failingProbeLayer = Layer.succeed(
	CommandProbe,
	CommandProbe.of({
		readVersion: (command: string) =>
			Effect.fail(
				new CommandProbeError({
					command,
					reason: "probe-failed",
					detail: "not found",
				}),
			),
	}),
);

function rootEffect(
	config: ForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition> = [nextjsFramework],
	versions: Readonly<Record<string, string>> = commandVersions,
) {
	const result = root.contribute({
		commandVersions: versions,
		config: resolveForgeConfig(config),
		frameworks,
	});

	if (!Effect.isEffect(result))
		throw new Error("Missing Effect Contribution: root");

	return result;
}

function rootContributions(
	config: ForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition> = [nextjsFramework],
) {
	return Effect.runPromise(
		rootEffect(config, frameworks).pipe(Effect.provide(probeLayer)),
	);
}

function syncContributions(
	addon: AddonDefinition<ResolvedForgeConfig>,
	config: ForgeConfig,
): ReadonlyArray<Contribution> {
	const result = addon.contribute({
		commandVersions: {},
		config: resolveForgeConfig(config),
		frameworks: [nextjsFramework],
	});

	if (Effect.isEffect(result) || result instanceof Promise)
		throw new Error(`Unexpected Async Contribution: ${addon.id}`);

	return result;
}

function jsonSurface(
	contributions: ReadonlyArray<Contribution>,
	surface: ManagedSurfaceName,
): Record<string, unknown> {
	for (const contribution of contributions)
		if (
			contribution._tag === "ManagedJsonSurfaceContribution" &&
			contribution.surface === surface
		)
			return contribution.value;

	throw new Error(`Missing JSON Surface: ${surface}`);
}

function linesSurface(
	contributions: ReadonlyArray<Contribution>,
	surface: ManagedSurfaceName,
) {
	for (const contribution of contributions)
		if (
			contribution._tag === "ManagedLinesSurfaceContribution" &&
			contribution.surface === surface
		)
			return contribution;

	throw new Error(`Missing Lines Surface: ${surface}`);
}

type WorkspaceDependencies = Parameters<
	Extract<Contribution, { _tag: "CatalogFileContribution" }>["render"]
>[0];

const emptyWorkspace: WorkspaceDependencies = {
	catalog: [],
	referenced: new Set(),
};

function pnpmYaml(
	config: ForgeConfig,
	workspace: WorkspaceDependencies = emptyWorkspace,
): string {
	for (const contribution of syncContributions(pnpm, config))
		if (contribution._tag === "CatalogFileContribution")
			return contribution.render(workspace);

	throw new Error("Missing Catalog File: pnpm-workspace.yaml");
}

function bunTrusted(referenced: ReadonlySet<string>): unknown {
	for (const contribution of syncContributions(bun, { packageManager: "Bun" }))
		if (contribution._tag === "WorkspaceJsonContribution")
			return contribution.derive({ catalog: [], referenced })
				.trustedDependencies;

	return undefined;
}

function entry(
	name: string,
	version: string,
	catalog = "",
): WorkspaceCatalogEntry {
	return { catalog, name, version };
}

function leafFile(
	contributions: ReadonlyArray<Contribution>,
	path: string,
): string {
	for (const contribution of contributions)
		if (
			contribution._tag === "LeafTextFileContribution" &&
			contribution.path === path
		)
			return contribution.content;

	throw new Error(`Missing Leaf File: ${path}`);
}

describe("package overrides", () => {
	const managers: ReadonlyArray<NonNullable<ForgeConfig["packageManager"]>> = [
		"pnpm",
		"npm",
		"Bun",
		"Yarn",
	];

	it.each(managers)(
		"pins lightningcss only for NativeWind with %s",
		async (packageManager) => {
			for (const selected of [false, true]) {
				const config: ForgeConfig = {
					packageManager,
					mobile: "expo",
					nativeStyleFramework: selected ? "nativewind" : undefined,
				};

				const packageJson = jsonSurface(
					await Effect.runPromise(
						rootEffect(config, [nextjsFramework, expoFramework], {
							...commandVersions,
							bun: "1.3.0",
							yarn: "4.0.0",
						}).pipe(Effect.provide(probeLayer)),
					),
					"rootPackageJson",
				);

				const key = packageManager === "Yarn" ? "resolutions" : "overrides";
				if (selected && packageManager !== "pnpm")
					expect(packageJson[key]).toEqual({ lightningcss: "1.30.1" });
				else expect(packageJson).not.toHaveProperty(key);

				expect(packageJson).not.toHaveProperty(
					key === "overrides" ? "resolutions" : "overrides",
				);
			}
		},
	);

	it("pins effect for drizzle on npm only", async () => {
		const rootPackageJson = async (config: ForgeConfig) =>
			jsonSurface(
				await Effect.runPromise(
					rootEffect(config, [nextjsFramework], {
						...commandVersions,
						bun: "1.3.0",
						yarn: "4.0.0",
					}).pipe(Effect.provide(probeLayer)),
				),
				"rootPackageJson",
			);

		expect(
			await rootPackageJson({ packageManager: "npm", orm: "drizzle" }),
		).toHaveProperty("overrides", { effect: "4.0.0-rc.113" });

		expect(
			await rootPackageJson({ packageManager: "npm", orm: "prisma" }),
		).not.toHaveProperty("overrides");

		expect(
			await rootPackageJson({ packageManager: "Bun", orm: "drizzle" }),
		).not.toHaveProperty("overrides");

		expect(
			await rootPackageJson({ packageManager: "Yarn", orm: "drizzle" }),
		).not.toHaveProperty("resolutions");

		expect(pnpmYaml({ orm: "drizzle" })).not.toContain("overrides:");
	});

	it("limits the pnpm minimatch override to Expo fingerprinting", () => {
		const workspace: WorkspaceDependencies = {
			catalog: [entry("expo", "58.0.0"), entry("nativewind", "5.0.0-rc.0")],
			referenced: new Set(["expo", "nativewind"]),
		};

		const base = pnpmYaml({ mobile: "expo" }, workspace);
		const selected = pnpmYaml(
			{ mobile: "expo", nativeStyleFramework: "nativewind" },
			workspace,
		);

		expect(base).toContain("  expo: 58.0.0\n");
		expect(base).toContain(
			'overrides:\n  "@expo/fingerprint>minimatch@^10": ^11.0.13\n',
		);

		expect(selected).toBe(`${base}  lightningcss: 1.30.1\n`);
		expect(pnpmYaml({}, workspace)).not.toContain("overrides:");
		expect(pnpmYaml({ nativeStyleFramework: "nativewind" }, workspace)).toBe(
			pnpmYaml({}, workspace),
		);
	});
});

describe("root workspace", () => {
	it("protects Forge state with a gitattributes lines surface", async () => {
		const attributes = linesSurface(
			await rootContributions({}),
			"gitattributes",
		);

		expect(attributes.section).toBe("Forge state");
		expect(attributes.lines).toEqual([".forge/** -text"]);
	});

	it("probes create plans but reuses persisted versions for installed plans", async () => {
		const config = { slug: "acme", web: "nextjs" } satisfies ForgeConfig;
		const firstVersions = {
			node: "24.11.0",
			pnpm: "10.12.1",
		};

		const secondVersions = {
			node: "22.1.0",
			pnpm: "11.0.0",
		};

		const firstCreate = await plannedProject(config, firstVersions);
		const secondCreate = await plannedProject(config, secondVersions);
		const firstPackageJson = firstCreate.writes.find(
			(write) => write.path === "package.json",
		)?.content;

		const secondPackageJson = secondCreate.writes.find(
			(write) => write.path === "package.json",
		)?.content;

		expect(firstPackageJson).not.toBe(secondPackageJson);

		const { createPlan, installedPlans } = await replannedProject(
			config,
			firstVersions,
			secondVersions,
			{ node: "26.2.0", pnpm: "11.1.0" },
		);

		const files = (plan: typeof createPlan) =>
			plan.writes
				.map(({ content, path }) => ({ content, path }))
				.sort((left, right) => left.path.localeCompare(right.path));

		expect(installedPlans).toHaveLength(2);
		for (const installedPlan of installedPlans)
			expect(files(installedPlan)).toEqual(files(createPlan));

		expect(
			createPlan.writes.find((write) => write.path === "pnpm-workspace.yaml")
				?.content,
		).toContain('"@types/node": ^24.0.0\n');
	});

	it("pins the probed pnpm toolchain without workspaces", async () => {
		const packageJson = jsonSurface(
			await rootContributions({ slug: "acme" }),
			"rootPackageJson",
		);

		expect(packageJson).toMatchObject({
			name: "acme",
			private: true,
			packageManager: "pnpm@10.12.1",
			engines: { node: "22.11.0", pnpm: "^10.12.1" },
		});

		expect(packageJson).not.toHaveProperty("workspaces");
	});

	it("declares workspaces and npm engines for npm projects", async () => {
		const packageJson = jsonSurface(
			await rootContributions({ packageManager: "npm" }),
			"rootPackageJson",
		);

		expect(packageJson).toMatchObject({
			packageManager: "npm@11.0.0",
			engines: { node: "22.11.0", npm: "^11.0.0" },
			workspaces: ["apps/*", "packages/*", "tooling/*"],
		});
	});

	it("wires turbo build env and outputs from the selections", async () => {
		const turso = jsonSurface(
			await rootContributions({
				database: "sqlite",
				databaseProvider: "turso",
				orm: "drizzle",
			}),
			"workspaceConfig",
		);

		expect(turso).toMatchObject({
			tasks: {
				build: { env: ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"] },
			},
		});

		expect(turso).not.toHaveProperty("tasks.build.outputs");

		const nextjs = jsonSurface(
			await rootContributions({ web: "nextjs" }),
			"workspaceConfig",
		);

		expect(nextjs).toMatchObject({
			tasks: {
				build: { outputs: [".next/**", "!.next/cache/**"] },
			},
		});

		expect(nextjs).not.toHaveProperty("tasks.build.env");

		const bare = jsonSurface(await rootContributions({}), "workspaceConfig");

		expect(bare).toMatchObject({
			$schema: "https://turborepo.com/schema.json",
			ui: "tui",
			tasks: {
				build: {
					dependsOn: ["^build"],
					inputs: ["$TURBO_DEFAULT$", ".env*", "$TURBO_ROOT$/.env"],
				},
				dev: { cache: false, persistent: true },
				typecheck: { dependsOn: ["^typecheck"] },
			},
		});

		expect(bare).not.toHaveProperty("tasks.build.env");
		expect(bare).not.toHaveProperty("tasks.build.outputs");
	});

	it("reads turbo build outputs from the selected framework", async () => {
		const framework = defineFramework({
			buildOutputs: ["dist/client/**", "dist/server/**"],
			configFile: "start.config.ts",
			id: "tanstack-start",
			ignoreDirs: [".tanstack/"],
			name: "TanStack Start",
			sourceRoot: "",
			slots: [],
			tsconfigPreset: { content: {}, name: "tanstack-start" },
		});

		const workspace = jsonSurface(
			await rootContributions({ web: "tanstack-start" }, [framework]),
			"workspaceConfig",
		);

		expect(workspace).toMatchObject({
			tasks: {
				build: { outputs: ["dist/client/**", "dist/server/**"] },
			},
		});
	});

	it("pins the probed node version in .nvmrc for Node.js projects", async () => {
		expect(leafFile(await rootContributions({}), ".nvmrc")).toBe("v22.11.0\n");
	});

	it("pins the probed node version in .nvmrc for Bun projects", async () => {
		const layer = Layer.succeed(
			CommandProbe,
			CommandProbe.of({
				readVersion: (command: string) => {
					const versions: Record<string, string> = {
						bun: "1.3.2",
						node: "24.1.0",
						pnpm: "10.12.1",
					};

					const version = versions[command];
					return version === undefined
						? Effect.fail(
								new CommandProbeError({
									command,
									reason: "probe-failed",
									detail: "not found",
								}),
							)
						: Effect.succeed(version);
				},
			}),
		);

		const versions = await Effect.runPromise(
			probeWorkspaceCommandVersions({ runtime: "Bun" }).pipe(
				Effect.provide(layer),
			),
		);

		const contributions = await Effect.runPromise(
			rootEffect({ runtime: "Bun" }, [nextjsFramework], versions).pipe(
				Effect.provide(layer),
			),
		);

		expect(leafFile(contributions, ".nvmrc")).toBe("v24.1.0\n");
		expect(jsonSurface(contributions, "rootPackageJson")).toMatchObject({
			engines: { bun: "1.3.2" },
		});
	});

	it("falls back to the minimum node major for .nvmrc when node probing fails", async () => {
		const layer = Layer.succeed(
			CommandProbe,
			CommandProbe.of({
				readVersion: (command: string) =>
					command === "node"
						? Effect.fail(
								new CommandProbeError({
									command,
									reason: "probe-failed",
									detail: "not found",
								}),
							)
						: Effect.succeed(command === "bun" ? "1.3.2" : "10.12.1"),
			}),
		);

		const versions = await Effect.runPromise(
			probeWorkspaceCommandVersions({ runtime: "Bun" }).pipe(
				Effect.provide(layer),
			),
		);

		const contributions = await Effect.runPromise(
			rootEffect({ runtime: "Bun" }, [nextjsFramework], versions).pipe(
				Effect.provide(layer),
			),
		);

		expect(leafFile(contributions, ".nvmrc")).toBe(
			`v${runtimes.node.minimumMajor}\n`,
		);
	});

	it("fails with a generator error when the runtime probe fails", async () => {
		const error = await Effect.runPromise(
			probeWorkspaceCommandVersions({}).pipe(
				Effect.flip,
				Effect.provide(failingProbeLayer),
			),
		);

		expect(error).toBeInstanceOf(ForgeError);
		expect(error.message).toBe("Command Version Probe Failed: node not found");
	});

	it("fails with a generator error when the package manager probe fails", async () => {
		const error = await Effect.runPromise(
			probeWorkspaceCommandVersions({ packageManager: "Bun" }).pipe(
				Effect.flip,
				Effect.provide(probeLayer),
			),
		);

		expect(error).toBeInstanceOf(ForgeError);
		expect(error.message).toBe("Command Version Probe Failed: bun not found");
	});
});

describe("pnpm workspace", () => {
	it("writes only the packages block for a workspace with no dependencies", () => {
		expect(pnpmYaml({})).toBe(
			'packages:\n  - "apps/*"\n  - "packages/*"\n  - "tooling/*"\n',
		);
	});

	it("quotes scoped package names and leaves bare names unquoted", () => {
		const yaml = pnpmYaml(
			{},
			{
				catalog: [
					entry("@tanstack/react-query", versions.tanstackReactQuery.version),
					entry("next", versions.next.version),
				],
				referenced: new Set(),
			},
		);

		expect(yaml).toContain(
			`  "@tanstack/react-query": ${versions.tanstackReactQuery.version}`,
		);

		expect(yaml).toContain(`  next: ${versions.next.version}`);
		expect(yaml).not.toContain('"next"');
	});

	it("groups the flat catalog with comments and blank separators", () => {
		const yaml = pnpmYaml(
			{},
			{
				catalog: [
					entry("typescript", "7.0.2"),
					entry("next", "16.4.3"),
					entry("@types/node", "^26.0.0"),
					entry("left-pad", "^1.3.0"),
				],
				referenced: new Set(),
			},
		);

		expect(yaml).toContain(
			'catalog:\n  # Framework\n  next: 16.4.3\n\n  # Tooling\n  typescript: 7.0.2\n\n  # Types\n  "@types/node": ^26.0.0\n\n  left-pad: ^1.3.0\n',
		);
	});

	it("writes one named catalog per group in scoped mode", () => {
		const yaml = pnpmYaml(
			{},
			{
				catalog: [
					entry("vitest", "^5.0.0", "tooling"),
					entry("next", "16.4.3", "framework"),
					entry("typescript", "7.0.2", "tooling"),
				],
				referenced: new Set(),
			},
		);

		expect(yaml).toContain(
			"catalogs:\n  framework:\n    next: 16.4.3\n\n  tooling:\n    typescript: 7.0.2\n    vitest: ^5.0.0\n",
		);

		expect(yaml).not.toContain("\ncatalog:");
	});

	it("reads back the catalog entries it writes", () => {
		const catalog = [
			entry("@types/node", "^26.0.0"),
			entry("next", "16.4.3"),
			entry("superjson", "^2.2.5", "utilities"),
			entry("typescript", "7.0.2", "tooling"),
		];

		const read = readPnpmCatalog(
			pnpmYaml({}, { catalog, referenced: new Set() }),
		);

		expect(read).toHaveLength(catalog.length);
		expect(read).toEqual(expect.arrayContaining(catalog));
	});

	it("quotes versions that are not plain YAML scalars and reads them back", () => {
		const catalog = [
			entry("any", "*"),
			entry("range", ">=1.2.0 <2"),
			entry("alias", "npm:other@^1.0.0"),
			entry("quoted", 'it"s'),
			entry("major", "1"),
			entry("minor", "1.2"),
			entry("tag", "true"),
			entry("empty", "null"),
			entry("pinned", "16.4.3"),
			entry("dotted", "1."),
			entry("exponent", "1.e3"),
			entry("caret", "^19.2.5"),
			entry("prerelease", "1.0.0-rc.5-ab785fc"),
		];

		const yaml = pnpmYaml({}, { catalog, referenced: new Set() });

		expect(yaml).toContain('  any: "*"\n');
		expect(yaml).toContain('  range: ">=1.2.0 <2"\n');
		expect(yaml).toContain('  major: "1"\n');
		expect(yaml).toContain('  minor: "1.2"\n');

		expect(yaml).toContain('  tag: "true"\n');
		expect(yaml).toContain('  empty: "null"\n');

		expect(yaml).toContain("  pinned: 16.4.3\n");
		expect(yaml).toContain('  dotted: "1."\n');
		expect(yaml).toContain('  exponent: "1.e3"\n');

		expect(yaml).toContain("  caret: ^19.2.5\n");
		expect(yaml).toContain("  prerelease: 1.0.0-rc.5-ab785fc\n");
		expect(readPnpmCatalog(yaml)).toEqual(expect.arrayContaining(catalog));
	});

	it("approves build scripts only for packages the workspace references", () => {
		expect(
			pnpmYaml({}, { catalog: [], referenced: new Set(["next", "react"]) }),
		).not.toContain("allowBuilds:");

		expect(
			pnpmYaml(
				{},
				{ catalog: [], referenced: new Set(["prisma", "vite", "lefthook"]) },
			),
		).toContain(
			'allowBuilds:\n  "@prisma/engines": true\n  esbuild: true\n  lefthook: true\n  prisma: true\n',
		);
	});
});

describe("yarn workspace", () => {
	it("forces the node-modules linker", () => {
		const contributions = syncContributions(yarn, { packageManager: "Yarn" });

		expect(leafFile(contributions, ".yarnrc.yml")).toBe(
			"nodeLinker: node-modules\n",
		);
	});

	it("ignores yarn state files while keeping the release allowlist", () => {
		const gitignore = linesSurface(
			syncContributions(yarn, { packageManager: "Yarn" }),
			"gitignore",
		);

		expect(gitignore.section).toBe("Yarn");
		expect(gitignore.lines).toEqual([
			".pnp.*",
			".yarn/*",
			"!.yarn/patches",
			"!.yarn/plugins",
			"!.yarn/releases",
			"!.yarn/sdks",
			"!.yarn/versions",
		]);
	});
});

describe("bun workspace", () => {
	it("only runs for bun projects", () => {
		expect(bun.when(resolveForgeConfig({ packageManager: "Bun" }))).toBe(true);
		expect(bun.when(resolveForgeConfig({ packageManager: "pnpm" }))).toBe(
			false,
		);

		expect(bun.when(resolveForgeConfig({}))).toBe(false);
	});

	it("trusts nothing when no referenced package needs a build script", () => {
		expect(bunTrusted(new Set(["next"]))).toBeUndefined();
	});

	it.each([
		["lefthook"],
		["vite", "tsx"],
		["prisma", "@prisma/adapter-better-sqlite3"],
	])("trusts the same packages pnpm approves for %s", (...names) => {
		const referenced = new Set(names);
		const yaml = pnpmYaml({}, { catalog: [], referenced });
		const approved = yaml
			.slice(yaml.indexOf("allowBuilds:\n") + "allowBuilds:\n".length)
			.split("\n")
			.filter((line) => line.endsWith(": true"))
			.map((line) => line.trim().replace(/^"?([^"]+)"?: true$/, "$1"));

		expect(approved.length).toBeGreaterThan(0);
		expect(bunTrusted(referenced)).toEqual(approved);
	});
});
