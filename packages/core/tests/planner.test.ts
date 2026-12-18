import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Cause, Effect, Exit, Layer, Option, Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { EnsureModuleContribution } from "../src/authoring";
import { PackageConfigSchema } from "../src/config";
import { ForgeError } from "../src/errors";
import {
	type AddonDefinition,
	Apply,
	CliVersion,
	CommandProbe,
	ConfigStore,
	type Contribution,
	CoreLive,
	catalogFile,
	type DefinitionRegistry,
	type DiscoveredModule,
	defineAdapter,
	defineAddon,
	defineFramework,
	defineRegistry,
	defineTemplate,
	derivedTextFile,
	ensureAppModule,
	ensuredModuleTarget,
	ensurePackageModule,
	type InstalledPlanningSeed,
	type InstallRecord,
	leafTextFile,
	moduleCapabilities,
	moduleTarget,
	Planner,
	projectTarget,
	Refusal,
	Renderer,
	State,
	Subprocess,
	slotPath,
	starterGroup,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceText,
	templateModuleTarget,
	workspaceJson,
} from "../src/index";
import type { ProjectPlan } from "../src/planner";
import { retargetAdoptedContribution } from "../src/planner/evaluate";
import type { RenderBucket } from "../src/renderer";
import type { ModuleRecord } from "../src/state-format";
import {
	readJson,
	readLockfile,
	withTempDir,
	writeJson,
	writeText,
} from "./harness";

interface TestConfig extends Record<string, unknown> {
	readonly audit?: boolean;
	readonly auth?: boolean;
	readonly backend?: "hono";
	readonly collision?: boolean;
	readonly database?: "postgres" | "sqlite";
	readonly dual?: boolean;
	readonly kit?: boolean;
	readonly logs?: boolean;
	readonly metrics?: boolean;
	readonly orm?: "a" | "b";
	readonly packageManager?: string;
	readonly rpc?: "trpc";
	readonly style?: "tailwind";
	readonly theme?: boolean;
	readonly ui?: boolean;
	readonly web?: "nextjs" | "tanstack-start";
}

const coreLayer = CoreLive.pipe(
	Layer.provide(Layer.succeed(CliVersion, { version: "test-cli-version" })),
	Layer.provideMerge(NodeServices.layer),
);

const decodePackageConfig = Schema.decodeSync(
	Schema.fromJsonString(PackageConfigSchema),
);

const decodePackageJson = Schema.decodeSync(
	Schema.fromJsonString(
		Schema.Struct({
			dependencies: Schema.Record(Schema.String, Schema.String),
		}),
	),
);

function planCreateEffect(
	directory: string,
	config: TestConfig,
	registry: DefinitionRegistry<TestConfig>,
) {
	return Effect.flatMap(Planner, (planner) =>
		planner.planCreate(directory, config, registry, {}),
	).pipe(Effect.provide(coreLayer));
}

function planInstalledEffect(
	directory: string,
	config: TestConfig,
	installs: ReadonlyArray<InstallRecord>,
	registry: DefinitionRegistry<TestConfig>,
) {
	return Effect.flatMap(Planner, (planner) =>
		planner.planInstalled(directory, config, installs, registry, {}),
	).pipe(Effect.provide(coreLayer));
}

function planInstalledWithSeedEffect(
	directory: string,
	config: TestConfig,
	installs: ReadonlyArray<InstallRecord>,
	registry: DefinitionRegistry<TestConfig>,
	seed: Pick<InstalledPlanningSeed, "additions" | "removedRoots" | "only">,
) {
	return Effect.gen(function* () {
		const planner = yield* Planner;
		const modules = yield* ConfigStore.discover(directory);
		const manifest = yield* State.readManifestOrDefault(directory);
		return yield* planner.planInstalled(
			directory,
			config,
			installs,
			registry,
			{},
			{ modules, records: manifest.modules, ...seed },
		);
	}).pipe(Effect.provide(coreLayer));
}

function planInstalledWithDiscoveryEffect(
	directory: string,
	config: TestConfig,
	installs: ReadonlyArray<InstallRecord>,
	registry: DefinitionRegistry<TestConfig>,
	discovered: ReadonlyArray<DiscoveredModule>,
) {
	const syntheticConfigStore = Layer.effect(
		ConfigStore,
		Effect.map(ConfigStore, (configStore) => ({
			...configStore,
			discover: () => Effect.succeed([...discovered]),
		})),
	).pipe(Layer.provide(ConfigStore.Default));

	const plannerLayer = Planner.Default.pipe(
		Layer.provide(
			Layer.mergeAll(
				CommandProbe.Default.pipe(Layer.provide(Subprocess.Default)),
				syntheticConfigStore,
				Renderer.Default,
				State.Default.pipe(
					Layer.provide(
						Layer.succeed(CliVersion, { version: "test-cli-version" }),
					),
				),
			),
		),
		Layer.provide(NodeServices.layer),
	);

	return Effect.flatMap(Planner, (planner) =>
		planner.planInstalled(directory, config, installs, registry, {}),
	).pipe(Effect.provide(plannerLayer));
}

function applyPlanEffect(directory: string, plan: ProjectPlan) {
	return Apply.applyPlan(directory, {
		lockfile: plan.lockfile,
		manifest: plan.manifest,
		removals: plan.removals,
		writes: plan.writes.map((write) => ({
			artifactId: write.artifactId,
			content: write.content,
			path: write.path,
		})),
	}).pipe(Effect.provide(coreLayer));
}

function plannerFailure(exit: Exit.Exit<unknown, unknown>) {
	if (!Exit.isFailure(exit)) return undefined;

	const failure = Cause.findErrorOption(exit.cause);
	if (Option.isNone(failure)) return undefined;

	return failure.value instanceof ForgeError ? failure.value : undefined;
}

function refusalFailure(exit: Exit.Exit<unknown, unknown>) {
	if (!Exit.isFailure(exit)) return undefined;

	const failure = Cause.findErrorOption(exit.cause);
	if (Option.isNone(failure)) return undefined;

	return failure.value instanceof Refusal ? failure.value : undefined;
}

function moduleIdByRoot(
	modules: Readonly<Record<string, ModuleRecord>>,
	root: string,
) {
	return Object.entries(modules).find(
		([, record]) => record.root === root,
	)?.[0];
}

function testRegistry(
	extraAddons: ReadonlyArray<AddonDefinition<TestConfig>> = [],
	templateVersion = 1,
) {
	const framework = defineFramework({
		id: "nextjs",
		configFile: "next.config.ts",
		buildOutputs: [".next/**", "!.next/cache/**"],
		ignoreDirs: [".next/"],
		name: "Next.js",
		sourceRoot: "",
		slots: ["layout"],
		tsconfigPreset: { content: {}, name: "nextjs" },
	});

	const template = defineTemplate<TestConfig>({
		id: "nextjs/base",
		framework: "nextjs",
		name: "Base",
		version: templateVersion,
		category: "web",
		when: (config) => config.web === "nextjs",
		contribute: () => [
			ensureAppModule("web", "apps/web", {
				framework: "nextjs",
				template: { id: "nextjs/base", version: templateVersion },
				slots: { layout: "app/layout.tsx" },
			}),
			surfaceText(ensuredModuleTarget("web"), "layout", "base-layout"),
		],
	});

	const ui = defineAddon<TestConfig>({
		id: "ui",
		name: "UI Package",
		version: "0.1.0",
		category: "ui",
		exclusive: true,
		targetMode: "single",
		compatibility: {
			app: {
				frameworks: ["nextjs"],
				requiredSlots: ["layout"],
			},
		},
		when: (config) => config.ui === true,
		contribute: () => [
			ensurePackageModule("ui", "packages/ui", {
				packageType: "library",
				template: { id: "ui", version: 1 },
				capabilities: ["ui"],
				slots: { utils: "src/lib/utils.ts" },
			}),
			leafTextFile(
				ensuredModuleTarget("ui"),
				"src/lib/utils.ts",
				"export const ui = true;\n",
			),
		],
	});

	return defineRegistry({
		frameworks: [framework],
		templates: [template],
		addons: [ui, ...extraAddons],
	});
}

function moduleBucketId(bucket: RenderBucket) {
	return bucket.kind === "module" ? bucket.moduleId : undefined;
}

describe("starter text surfaces", () => {
	it.each([true, false])("plans and locks starter=%s", async (starter) => {
		await withTempDir("planner-starter-surface", async (directory) => {
			const template = defineTemplate<TestConfig>({
				id: "nextjs/base",
				name: "Next.js Base",
				category: "web",
				version: 1,
				framework: "nextjs",
				when: (config) => config.web === "nextjs",
				contribute: () => [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: { layout: "app/layout.tsx" },
					}),
					surfaceText(ensuredModuleTarget("web"), "layout", "base", {
						priority: 0,
						...(starter ? { update: "starter" } : {}),
					}),
					surfaceText(ensuredModuleTarget("web"), "layout", "override", {
						priority: 1,
						update: "starter",
					}),
				],
			});

			const registry = defineRegistry({
				frameworks: testRegistry().frameworks,
				templates: [template],
				addons: [],
			});

			const plan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, registry),
			);

			const write = plan.writes.find(
				(file) => file.path === "apps/web/app/layout.tsx",
			);

			if (write === undefined) throw new Error("Missing Planned Surface");

			expect(write.kind).toBe("surface");
			expect(write.content).toBe("override");
			expect(write.update).toBe(starter ? "starter" : undefined);
			expect(plan.lockfile.artifacts[write.artifactId]?.update).toBe(
				starter ? "starter" : undefined,
			);

			if (!starter) {
				expect(write).not.toHaveProperty("update");
				expect(plan.lockfile.artifacts[write.artifactId]).not.toHaveProperty(
					"update",
				);
			}
		});
	});
});

describe("derived text files", () => {
	const envAddon = defineAddon<TestConfig>({
		id: "env",
		name: "Env",
		version: "0.1.0",
		category: "tooling",
		exclusive: false,
		targetMode: "single",
		when: () => true,
		contribute: () => [
			surfaceLines(projectTarget(), "rootEnvExample", ['API_KEY=""'], {
				section: "Api",
			}),
		],
	});

	const summaryAddon = (path: string) =>
		defineAddon<TestConfig>({
			id: "summary",
			name: "Summary",
			version: "0.1.0",
			category: "tooling",
			exclusive: false,
			targetMode: "single",
			when: () => true,
			contribute: () => [
				derivedTextFile(
					path,
					(project) =>
						Effect.succeed(
							[
								...project.modules
									.map((module) => `${module.key}:${module.root}`)
									.sort(),
								project.files.get(".env.example") ?? "",
								String(project.files.has("packages/ui/src/lib/utils.ts")),
							].join("\n"),
						),
					{ update: "starter" },
				),
			],
		});

	it("renders after every surface and leaf file and locks as a starter", async () => {
		await withTempDir("planner-derived-file", async (directory) => {
			const plan = await Effect.runPromise(
				planCreateEffect(
					directory,
					{ web: "nextjs", ui: true },
					testRegistry([envAddon, summaryAddon("SUMMARY.md")]),
				),
			);

			const write = plan.writes.find((file) => file.path === "SUMMARY.md");
			if (write === undefined) throw new Error("Missing Derived File");

			expect(write.content).toBe(
				'ui:packages/ui\nweb:apps/web\n# Api\nAPI_KEY=""\n\ntrue',
			);

			expect(write.definitionIds).toEqual(["summary"]);
			expect(plan.lockfile.artifacts[write.artifactId]).toMatchObject({
				definitionIds: ["summary"],
				path: "SUMMARY.md",
				update: "starter",
			});
		});
	});

	it("keeps one file when a definition derives the same path twice", async () => {
		const twice = defineAddon<TestConfig>({
			id: "twice",
			name: "Twice",
			version: "0.1.0",
			category: "tooling",
			exclusive: false,
			targetMode: "single",
			when: () => true,
			contribute: () => [
				derivedTextFile("TWICE.md", () => Effect.succeed("once\n")),
				derivedTextFile("TWICE.md", () => Effect.succeed("once\n")),
			],
		});

		await withTempDir("planner-derived-twice", async (directory) => {
			const plan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, testRegistry([twice])),
			);

			expect(
				plan.writes.filter((file) => file.path === "TWICE.md"),
			).toHaveLength(1);
		});
	});

	it("refuses one definition deriving a path twice with different content", async () => {
		const conflicting = defineAddon<TestConfig>({
			id: "conflicting",
			name: "Conflicting",
			version: "0.1.0",
			category: "tooling",
			exclusive: false,
			targetMode: "single",
			when: () => true,
			contribute: () => [
				derivedTextFile("TWICE.md", () => Effect.succeed("first\n")),
				derivedTextFile("TWICE.md/", () => Effect.succeed("second\n")),
			],
		});

		await withTempDir("planner-derived-conflict", async (directory) => {
			const exit = await Effect.runPromiseExit(
				planCreateEffect(
					directory,
					{ web: "nextjs" },
					testRegistry([conflicting]),
				),
			);

			expect(plannerFailure(exit)?.message).toBe(
				"TWICE.md is written twice by conflicting, in two different ways.",
			);
		});
	});

	it("refuses a derived path another file already claims", async () => {
		await withTempDir("planner-derived-collision", async (directory) => {
			const exit = await Effect.runPromiseExit(
				planCreateEffect(
					directory,
					{ web: "nextjs" },
					testRegistry([envAddon, summaryAddon("./.env.example/")]),
				),
			);

			expect(plannerFailure(exit)?.message).toBe(
				".env.example is written by both env and summary.",
			);
		});
	});

	it("fails planning with the derivation's own generator error", async () => {
		const failing = defineAddon<TestConfig>({
			id: "failing",
			name: "Failing",
			version: "0.1.0",
			category: "tooling",
			exclusive: false,
			targetMode: "single",
			when: () => true,
			contribute: () => [
				derivedTextFile("FAIL.md", () =>
					Effect.fail(new ForgeError({ message: "No Summary" })),
				),
			],
		});

		await withTempDir("planner-derived-failure", async (directory) => {
			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, { web: "nextjs" }, testRegistry([failing])),
			);

			expect(plannerFailure(exit)?.message).toBe("No Summary");
		});
	});
});

function alternativesRegistry() {
	const ormAddon = (id: "orm-a" | "orm-b", orm: "a" | "b") =>
		defineAddon<TestConfig>({
			id,
			name: `ORM ${orm.toUpperCase()}`,
			version: "0.1.0",
			category: "orm",
			exclusive: true,
			targetMode: "single",
			when: (config) => config.orm === orm,
			contribute: () => [
				ensurePackageModule("db", "packages/db", {
					packageType: "library",
					template: { id: "db", version: 1 },
					capabilities: ["db"],
					slots: {},
				}),
				leafTextFile(
					ensuredModuleTarget("db"),
					"src/client.ts",
					`export const orm = "${orm}";\n`,
				),
			],
		});

	const auth = defineAddon<TestConfig>({
		id: "auth",
		name: "Auth",
		version: "0.1.0",
		category: "auth",
		exclusive: true,
		dependencies: [
			{ id: "orm-a", type: "addon" },
			{ id: "orm-b", type: "addon" },
		],
		targetMode: "single",
		when: (config) => config.auth === true,
		contribute: () => [
			ensurePackageModule("auth", "packages/auth", {
				packageType: "library",
				template: { id: "auth", version: 1 },
				capabilities: ["auth"],
				slots: {},
			}),
			leafTextFile(
				ensuredModuleTarget("auth"),
				"src/index.ts",
				"export const auth = true;\n",
			),
		],
	});

	return defineRegistry({
		frameworks: [],
		templates: [],
		addons: [ormAddon("orm-a", "a"), ormAddon("orm-b", "b"), auth],
	});
}

function templateDependencyRegistry(includeActiveAlternative: boolean) {
	const nextjs = defineTemplate<TestConfig>({
		id: "nextjs/base",
		framework: "nextjs",
		name: "Next.js Base",
		version: 1,
		category: "web",
		when: (config) => config.web === "nextjs",
		contribute: () => [],
	});

	const tanstack = defineTemplate<TestConfig>({
		id: "tanstack/base",
		framework: "tanstack",
		name: "TanStack Base",
		version: 1,
		category: "web",
		when: () => false,
		contribute: () => [],
	});

	const rpc = defineAddon<TestConfig>({
		id: "rpc",
		name: "RPC",
		version: "0.1.0",
		category: "addon",
		exclusive: false,
		dependencies: includeActiveAlternative
			? [
					{ id: "nextjs/base", type: "template" },
					{ id: "tanstack/base", type: "template" },
				]
			: [{ id: "tanstack/base", type: "template" }],
		targetMode: "single",
		when: (config) => config.rpc === "trpc",
		contribute: () => [
			leafTextFile(projectTarget(), "rpc.ts", "export const rpc = true;\n"),
		],
	});

	return defineRegistry({
		frameworks: [],
		templates: [nextjs, tanstack],
		addons: [rpc],
	});
}

describe("selected addon updates", () => {
	function fixture(contribute: (id: string) => readonly Contribution[]) {
		return defineRegistry({
			frameworks: [],
			templates: [],
			addons: ["logs", "metrics", "workspace"].map((id) =>
				defineAddon<TestConfig>({
					id,
					name: id,
					version: "1.0.0",
					category: "tooling",
					exclusive: false,
					targetMode: "single",
					when: () => true,
					contribute: () => [
						leafTextFile(projectTarget(), `${id}.txt`, id),
						...contribute(id),
					],
				}),
			),
		});
	}

	async function installed(
		root: string,
		initial: DefinitionRegistry<TestConfig>,
	) {
		const plan = await Effect.runPromise(planCreateEffect(root, {}, initial));
		await Effect.runPromise(
			Apply.applyPlan(root, plan).pipe(Effect.provide(coreLayer)),
		);

		return (next: DefinitionRegistry<TestConfig>, ...ids: string[]) =>
			Effect.runPromise(
				planInstalledWithSeedEffect(root, {}, plan.manifest.installs, next, {
					only: new Set(ids),
				}),
			);
	}

	it("keeps Node's conditional exports in the incoming order", async () => {
		await withTempDir("exports", async (root) => {
			const mappings = (updated: boolean) =>
				fixture((id) => [
					surfaceJson(
						projectTarget(),
						"rootPackageJson",
						id === "logs"
							? {
									exports: {
										...(updated ? { node: "./node.js" } : {}),
										default: "./index.js",
									},
								}
							: { [id]: true },
					),
				]);

			const update = await installed(root, mappings(false));
			const plan = await update(mappings(true), "logs");
			await Effect.runPromise(
				Apply.applyPlan(root, plan).pipe(Effect.provide(coreLayer)),
			);

			const value = await readJson<{ exports: Record<string, string> }>(
				join(root, "package.json"),
			);

			expect(Object.keys(value.exports)).toEqual(["node", "default"]);
		});
	});

	it("names the owners needed to restore a missing shared package", async () => {
		await withTempDir("missing", async (root) => {
			const update = await installed(root, registry("old"));
			await rm(join(root, "package.json"));
			await expect(update(registry("old"), "logs")).rejects.toThrow(/metrics/);
		});
	});

	it("requires omitted inputs before updating a derived file", async () => {
		await withTempDir("derived-scope", async (root) => {
			const derived = (version: string) =>
				fixture((id) => {
					if (id === "logs")
						return [
							derivedTextFile("summary.txt", (project) =>
								Effect.succeed(project.files.get("source.txt") ?? "missing"),
							),
						];

					if (id === "metrics")
						return [leafTextFile(projectTarget(), "source.txt", version)];

					return [];
				});

			const update = await installed(root, derived("v1"));
			await expect(update(derived("v1"), "logs")).resolves.toBeDefined();
			await expect(update(derived("v2"), "logs")).rejects.toThrow(/metrics/);

			const together = await update(derived("v2"), "logs", "metrics");
			expect(
				together.writes.find((file) => file.path === "summary.txt")?.content,
			).toBe("v2");
		});
	});

	it("leaves a collision between unrelated leaf files pending", async () => {
		await withTempDir("collision", async (root) => {
			const update = await installed(
				root,
				fixture(() => []),
			);

			const collision = fixture((id) =>
				id === "logs"
					? []
					: [leafTextFile(projectTarget(), "duplicate.txt", id)],
			);

			const plan = await update(collision, "logs");
			expect(plan.writes.map((write) => write.path)).toEqual(["logs.txt"]);
			await expect(update(collision, "metrics")).rejects.toThrow(/duplicate/);
		});
	});

	it("requires both owners when a new dependency changes build approvals", async () => {
		await withTempDir("approvals", async (root) => {
			const builds = (add: boolean) =>
				fixture((id) => {
					if (id === "workspace")
						return [
							workspaceJson("rootPackageJson", ({ referenced }) =>
								referenced.has("lefthook")
									? { trustedDependencies: ["lefthook"] }
									: {},
							),
						];

					if (id === "logs" && add)
						return [
							surfaceDependencies(projectTarget(), "rootPackageJson", [
								{ name: "lefthook", version: "1", type: "devDependencies" },
							]),
						];

					return [
						surfaceJson(projectTarget(), "rootPackageJson", { [id]: true }),
					];
				});

			const update = await installed(root, builds(false));
			await expect(update(builds(true), "logs")).rejects.toThrow(/workspace/);
			await expect(update(builds(true), "workspace")).rejects.toThrow(/logs/);
			await expect(
				update(builds(true), "logs", "workspace"),
			).resolves.toBeDefined();

			const user = join(root, "packages/local");
			await mkdir(user, { recursive: true });
			await writeJson(join(user, "package.json"), {
				dependencies: { lefthook: "1" },
			});

			await expect(update(builds(true), "logs")).resolves.toBeDefined();
		});
	});

	it("requires all providers when two incoming tools share a build approval", async () => {
		await withTempDir("shared-build", async (root) => {
			const tools = (add: boolean) =>
				fixture((id) => {
					if (id === "workspace")
						return [
							workspaceJson("rootPackageJson", ({ referenced }) =>
								referenced.has("tsx") || referenced.has("vitest")
									? { trustedDependencies: ["esbuild"] }
									: {},
							),
						];

					return add
						? [
								surfaceDependencies(projectTarget(), "rootPackageJson", [
									{
										name: id === "logs" ? "tsx" : "vitest",
										type: "devDependencies",
										version: "1",
									},
								]),
							]
						: [surfaceJson(projectTarget(), "rootPackageJson", { [id]: true })];
				});

			const update = await installed(root, tools(false));
			await expect(update(tools(true), "workspace")).rejects.toThrow(
				/logs.*metrics|metrics.*logs/,
			);

			await expect(update(tools(true), "workspace", "logs")).rejects.toThrow(
				/metrics/,
			);

			await expect(update(tools(true), "logs")).rejects.toThrow(/workspace/);
		});
	});

	it("keeps workspace JSON in step with catalog versions only when it uses them", async () => {
		await withTempDir("catalog-derived", async (root) => {
			const make = (version: string, usesCatalog: boolean) =>
				fixture((id) => {
					if (id === "workspace")
						return [
							workspaceJson("rootPackageJson", ({ catalog }) => ({
								lib: usesCatalog ? catalog[0]?.version : "1",
							})),
						];

					if (id !== "logs") return [];

					return [
						catalogFile("pnpm-workspace.yaml", {
							read: (raw) => [
								{ name: "lib", version: raw.trim(), catalog: "" },
							],
							render: ({ catalog }) => catalog[0]?.version ?? "",
						}),
						surfaceDependencies(projectTarget(), "rootPackageJson", [
							{ name: "lib", version, type: "devDependencies", catalog: "" },
						]),
					];
				});

			const update = await installed(root, make("1", true));
			await expect(update(make("2", false), "logs")).resolves.toBeDefined();
			await expect(update(make("2", true), "logs")).rejects.toThrow(
				/workspace/,
			);

			await expect(update(make("2", true), "workspace")).rejects.toThrow(
				/logs/,
			);
		});
	});

	it("drops old key owners after a full update keeps identical merged bytes", async () => {
		await withTempDir("owner-drop", async (root) => {
			const make = (version: string, shared: boolean, initial = false) =>
				fixture((id) => {
					if (id === "workspace" || (id === "metrics" && !shared)) return [];

					const dep = surfaceDependencies(projectTarget(), "rootPackageJson", [
						{ name: "lib", version, type: "devDependencies", catalog: "" },
					]);

					return id === "logs"
						? [
								dep,
								surfaceJson(projectTarget(), "rootPackageJson", {
									private: !initial,
								}),
								catalogFile("pnpm-workspace.yaml", {
									read: (raw) => [
										{ name: "lib", version: raw.trim(), catalog: "" },
									],
									render: ({ catalog }) => catalog[0]?.version ?? "",
								}),
							]
						: [dep];
				});

			const initial = await Effect.runPromise(
				planCreateEffect(root, {}, make("1", true, true)),
			);

			const apply = (plan: ProjectPlan) =>
				Effect.runPromise(
					Apply.applyPlan(root, plan).pipe(Effect.provide(coreLayer)),
				);

			await apply(initial);
			const path = join(root, "package.json");
			await writeJson(path, {
				private: false,
				devDependencies: { lib: "catalog:" },
				local: true,
			});

			const full = (shared: boolean) =>
				Effect.runPromise(
					planInstalledEffect(
						root,
						{},
						initial.manifest.installs,
						make("1", shared),
					),
				);

			await apply(await full(true));
			await apply(await full(false));

			const lock = await readLockfile(root);
			const pkg = Object.values(lock.artifacts).find(
				(file) => file.path === "package.json",
			);

			expect(pkg?.definitionIds).toEqual(["logs"]);
			expect(pkg?.base?.cells).toBeUndefined();
			await expect(
				Effect.runPromise(
					planInstalledWithSeedEffect(
						root,
						{},
						initial.manifest.installs,
						make("2", false),
						{ only: new Set(["logs"]) },
					),
				),
			).resolves.toBeDefined();
		});
	});

	it("requires every owner to restore a missing shared workspace config", async () => {
		await withTempDir("missing-turbo", async (root) => {
			const current = fixture((id) => [
				surfaceJson(projectTarget(), "workspaceConfig", { [id]: true }),
			]);

			const update = await installed(root, current);
			const path = join(root, "turbo.json");
			await expect(update(current, "logs")).resolves.toBeDefined();
			await rm(path);
			await expect(update(current, "logs")).rejects.toThrow(/metrics/);

			const plan = await update(current, "logs", "metrics", "workspace");
			await Effect.runPromise(
				Apply.applyPlan(root, plan).pipe(Effect.provide(coreLayer)),
			);

			expect(await readJson(path)).toEqual({
				logs: true,
				metrics: true,
				workspace: true,
			});
		});
	});

	it("keeps an unchanged catalog independent of workspace JSON", async () => {
		await withTempDir("catalog-json", async (root) => {
			const current = fixture((id) => {
				if (id === "workspace")
					return [workspaceJson("rootPackageJson", () => ({ private: true }))];

				if (id !== "logs") return [];

				return [
					surfaceDependencies(projectTarget(), "rootPackageJson", [
						{
							name: "lib",
							version: "1",
							type: "dependencies",
							catalog: "tools",
						},
					]),
				];
			});

			const update = await installed(root, current);
			await expect(update(current, "logs")).resolves.toBeDefined();
		});
	});

	it("requires the former consumer before moving a catalog entry", async () => {
		await withTempDir("catalog", async (root) => {
			const migration = (move: boolean) =>
				fixture((id) => {
					if (id === "workspace")
						return [
							catalogFile("pnpm-workspace.yaml", {
								read: (content) => [
									{ catalog: content.trim(), name: "lib", version: "1" },
								],
								render: ({ catalog }) => catalog[0]?.catalog ?? "",
							}),
						];

					return id === (move ? "logs" : "metrics")
						? [
								surfaceDependencies(projectTarget(), "rootPackageJson", [
									{
										name: "lib",
										version: "1",
										type: move ? "devDependencies" : "dependencies",
										catalog: move ? "modern" : "legacy",
									},
								]),
							]
						: [surfaceJson(projectTarget(), "rootPackageJson", { [id]: true })];
				});

			const config = { catalogs: "scoped" };
			const created = await Effect.runPromise(
				planCreateEffect(root, config, migration(false)),
			);

			await Effect.runPromise(
				Apply.applyPlan(root, created).pipe(Effect.provide(coreLayer)),
			);

			await expect(
				Effect.runPromise(
					planInstalledWithSeedEffect(
						root,
						config,
						created.manifest.installs,
						migration(true),
						{ only: new Set(["logs", "workspace"]) },
					),
				),
			).rejects.toThrow(/metrics/);
		});
	});

	it("fills missing key ownership when upgrading an unchanged merged base", async () => {
		await withTempDir("ownership", async (root) => {
			const current = registry("current");
			const created = await Effect.runPromise(
				planCreateEffect(root, {}, registry("old")),
			);

			const apply = (plan: ProjectPlan) =>
				Effect.runPromise(
					Apply.applyPlan(root, plan).pipe(Effect.provide(coreLayer)),
				);

			await apply(created);
			await writeJson(join(root, "package.json"), {
				scripts: { logs: "old", metrics: "old", local: "mine" },
			});

			const full = () =>
				Effect.runPromise(
					planInstalledEffect(root, {}, created.manifest.installs, current),
				);

			await apply(await full());
			const path = join(root, ".forge/lock.json");
			const lock = await readJson<{
				artifacts: Record<string, { base?: { cells?: unknown } }>;
			}>(path);

			for (const artifact of Object.values(lock.artifacts))
				if (artifact.base) delete artifact.base.cells;

			await writeJson(path, { ...lock, schemaVersion: 2 });
			const scoped = () =>
				Effect.runPromise(
					planInstalledWithSeedEffect(
						root,
						{},
						created.manifest.installs,
						registry("next"),
						{ only: new Set(["logs"]) },
					),
				);

			await expect(scoped()).rejects.toThrow(/without --only/);

			await apply(await full());
			await expect(scoped()).resolves.toBeDefined();
			const upgraded = await readJson<{ schemaVersion: number }>(path);
			expect(upgraded.schemaVersion).toBe(6);
		});
	});

	function registry(version: string, shared = false, coupled = false) {
		const addon = (id: string) =>
			defineAddon<TestConfig>({
				id,
				name: id,
				version: "1.0.0",
				category: "tooling",
				exclusive: false,
				targetMode: "single",
				when: () => true,
				dependencies:
					coupled && id === "logs" ? [{ type: "addon", id: "metrics" }] : [],
				contribute: () => [
					surfaceJson(projectTarget(), "rootPackageJson", {
						scripts: { [shared ? "test" : id]: version },
					}),
					leafTextFile(projectTarget(), `${id}.txt`, version),
				],
			});

		return defineRegistry({
			frameworks: [],
			templates: [],
			addons: [addon("logs"), addon("metrics")],
		});
	}

	it("advances just the selected script and preserves edits for the next update", async () => {
		await withTempDir("scope", async (root) => {
			const created = await Effect.runPromise(
				planCreateEffect(root, {}, registry("old")),
			);

			await Effect.runPromise(
				Apply.applyPlan(root, created).pipe(Effect.provide(coreLayer)),
			);

			const path = join(root, "package.json");
			await writeJson(path, { scripts: { logs: "old", metrics: "mine" } });

			const scoped = () =>
				planInstalledWithSeedEffect(
					root,
					{},
					created.manifest.installs,
					registry("new"),
					{ only: new Set(["logs"]) },
				);

			const plan = await Effect.runPromise(scoped());
			await writeFile(path, "invalid json");
			await expect(
				Effect.runPromise(
					Apply.applyPlan(root, plan, { resolutionPolicy: "forge" }).pipe(
						Effect.provide(coreLayer),
					),
				),
			).rejects.toThrow(/selected keys/);

			expect(await readFile(join(root, "logs.txt"), "utf8")).toBe("old");
			await writeJson(path, { scripts: { logs: "old", metrics: "mine" } });

			await Effect.runPromise(
				Apply.applyPlan(root, plan, { resolutionPolicy: "forge" }).pipe(
					Effect.provide(coreLayer),
				),
			);

			expect(await readJson(path)).toEqual({
				scripts: { logs: "new", metrics: "mine" },
			});

			expect(await readFile(join(root, "metrics.txt"), "utf8")).toBe("old");

			const repeat = await Effect.runPromise(scoped());
			const preview = await Effect.runPromise(
				Apply.previewPlan(root, repeat).pipe(Effect.provide(coreLayer)),
			);

			expect(preview.written).toEqual([]);

			const full = await Effect.runPromise(
				planInstalledEffect(
					root,
					{},
					created.manifest.installs,
					registry("new"),
				),
			);

			await expect(
				Effect.runPromise(
					Apply.previewPlan(root, full).pipe(Effect.provide(coreLayer)),
				),
			).rejects.toThrow(/metrics/);
		});
	});

	it.each([
		{ shared: true, coupled: false },
		{ shared: false, coupled: true },
	])(
		"names the other owner before changing coupled data %o",
		async ({ shared, coupled }) => {
			await withTempDir("coupled", async (root) => {
				const created = await Effect.runPromise(
					planCreateEffect(root, {}, registry("old", shared, coupled)),
				);

				await Effect.runPromise(
					Apply.applyPlan(root, created).pipe(Effect.provide(coreLayer)),
				);

				const scoped = planInstalledWithSeedEffect(
					root,
					{},
					created.manifest.installs,
					registry("new", shared, coupled),
					{ only: new Set(["logs"]) },
				);

				await expect(Effect.runPromise(scoped)).rejects.toThrow(/metrics/);
				expect(await readFile(join(root, "logs.txt"), "utf8")).toBe("old");
			});
		},
	);
});

function sharedModuleRegistry() {
	const telemetryAddon = (
		id: "logs" | "metrics",
		slot: "client" | "provider",
	) =>
		defineAddon<TestConfig>({
			id,
			name: id === "logs" ? "Logs" : "Metrics",
			version: "0.1.0",
			category: "tooling",
			exclusive: false,
			targetMode: "single",
			when: (config) => config[id] === true,
			contribute: () => [
				ensurePackageModule("telemetry", "packages/telemetry", {
					packageType: "library",
					template: { id: "telemetry", version: 1 },
					capabilities: [id],
					slots: { [slot]: `src/${slot}.ts` },
				}),
				leafTextFile(
					ensuredModuleTarget("telemetry"),
					`src/${id}.ts`,
					`export const ${id} = true;\n`,
				),
			],
		});

	return defineRegistry({
		frameworks: [],
		templates: [],
		addons: [
			telemetryAddon("logs", "client"),
			telemetryAddon("metrics", "provider"),
		],
	});
}

function versionedRegistry(content: string) {
	return defineRegistry({
		frameworks: [],
		templates: [],
		addons: [
			defineAddon<TestConfig>({
				id: "logs",
				name: "Logs",
				version: "0.1.0",
				category: "tooling",
				exclusive: false,
				targetMode: "single",
				when: (config) => config.logs === true,
				contribute: () => [
					ensurePackageModule("telemetry", "packages/telemetry", {
						packageType: "library",
						template: { id: "telemetry", version: 1 },
						capabilities: ["logs"],
						slots: {},
					}),
					leafTextFile(
						ensuredModuleTarget("telemetry"),
						"src/logs.ts",
						content,
					),
				],
			}),
		],
	});
}

function ownershipRegistry() {
	const kitAddon = (id: "logs" | "audit", root: string) =>
		defineAddon<TestConfig>({
			id,
			name: id === "logs" ? "Logs" : "Audit",
			version: "0.1.0",
			category: "tooling",
			exclusive: false,
			targetMode: "single",
			when: (config) => config[id] === true,
			contribute: () => [
				ensurePackageModule(id, root, {
					packageType: "library",
					template: { id: "kit", version: 1 },
					capabilities: [id],
					slots: {},
				}),
				leafTextFile(
					ensuredModuleTarget(id),
					`src/${id}.ts`,
					`export const ${id} = true;\n`,
				),
			],
		});

	return defineRegistry({
		frameworks: [],
		templates: [],
		addons: [
			kitAddon("logs", "packages/telemetry"),
			kitAddon("audit", "packages/audit"),
		],
	});
}

function siblingRegistry() {
	return defineRegistry({
		frameworks: [],
		templates: [],
		addons: [
			defineAddon<TestConfig>({
				id: "dual",
				name: "Dual",
				version: "0.1.0",
				category: "tooling",
				exclusive: false,
				targetMode: "single",
				when: (config) => config.dual === true,
				contribute: () => [
					ensurePackageModule("one", "packages/one", {
						packageType: "library",
						template: { id: "kit", version: 1 },
						capabilities: [],
						slots: {},
					}),
					leafTextFile(
						ensuredModuleTarget("one"),
						"src/one.ts",
						"export const one = true;\n",
					),
					ensurePackageModule("two", "packages/two", {
						packageType: "library",
						template: { id: "kit", version: 1 },
						capabilities: [],
						slots: {},
					}),
					leafTextFile(
						ensuredModuleTarget("two"),
						"src/two.ts",
						"export const two = true;\n",
					),
				],
			}),
		],
	});
}

function ensureConflictRegistry(
	first: EnsureModuleContribution,
	second: EnsureModuleContribution,
) {
	const ensureAddon = (id: string, contribution: EnsureModuleContribution) =>
		defineAddon<TestConfig>({
			id,
			name: id,
			version: "0.1.0",
			category: "tooling",
			exclusive: false,
			targetMode: "single",
			when: () => true,
			contribute: () => [contribution],
		});

	return defineRegistry({
		frameworks: [],
		templates: [],
		addons: [ensureAddon("first", first), ensureAddon("second", second)],
	});
}

const adapterGuardNextjs = defineFramework({
	id: "nextjs",
	configFile: "next.config.ts",
	buildOutputs: [],
	ignoreDirs: [],
	name: "Next.js",
	sourceRoot: "",
	slots: ["integration"],
	tsconfigPreset: { content: {}, name: "nextjs" },
});

const adapterGuardAstro = defineFramework({
	id: "astro",
	configFile: "astro.config.ts",
	buildOutputs: [],
	ignoreDirs: [],
	name: "Astro",
	sourceRoot: "",
	slots: ["integration"],
	tsconfigPreset: { content: {}, name: "astro" },
});

const adapterGuardAddon = defineAddon<TestConfig>({
	id: "integration",
	name: "Integration",
	version: "0.1.0",
	category: "addon",
	exclusive: false,
	targetMode: "multiple",
	when: () => false,
	contribute: () => [],
});

const adapterGuardNextjsAdapter = defineAdapter<TestConfig>({
	addon: "integration",
	framework: "nextjs",
	requiredSlots: ["integration"],
	contribute: () => [],
});

const adapterGuardRegistry = defineRegistry({
	adapters: [adapterGuardNextjsAdapter],
	frameworks: [adapterGuardNextjs],
	templates: [],
	addons: [adapterGuardAddon],
});

const adapterGuardUnsupportedRegistry = defineRegistry({
	adapters: [adapterGuardNextjsAdapter],
	frameworks: [adapterGuardNextjs, adapterGuardAstro],
	templates: [],
	addons: [adapterGuardAddon],
});

describe("planner", () => {
	it("adopts every moved app of a multi-app template", async () => {
		await withTempDir("planner-moved-web-apps", async (directory) => {
			const apps = [
				{ key: "web", root: "apps/web", moved: "apps/site" },
				{ key: "admin", root: "apps/admin", moved: "apps/dashboard" },
				{ key: "docs", root: "apps/docs", moved: "apps/handbook" },
			] as const;

			const baseRegistry = testRegistry([]);
			const registry: DefinitionRegistry<TestConfig> = {
				...baseRegistry,
				templates: baseRegistry.templates.map((template) => ({
					...template,
					contribute: () =>
						apps.flatMap(({ key, root }) => [
							ensureAppModule(key, root, {
								framework: "nextjs",
								template: { id: "nextjs/base", version: 1 },
								slots: { layout: "app/layout.tsx" },
								...(key === "web" ? { role: "primary" as const } : {}),
							}),
							surfaceJson(ensuredModuleTarget(key), "packageJson", {
								name: `@acme/${key}`,
							}),
							surfaceText(ensuredModuleTarget(key), "layout", `${key}-layout`),
						]),
				})),
			};

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			for (const { root, moved } of apps)
				await rename(join(directory, root), join(directory, moved));

			const plan = await Effect.runPromise(
				planInstalledEffect(directory, { web: "nextjs" }, [], registry),
			);

			expect(
				Object.values(plan.manifest.modules)
					.map((module) => module.root)
					.sort(),
			).toEqual(["apps/dashboard", "apps/handbook", "apps/site"]);

			for (const { key, moved } of apps)
				expect(
					plan.writes.find((write) => write.path === `${moved}/app/layout.tsx`)
						?.content,
				).toBe(`${key}-layout`);
		});
	});

	it("adopts a moved primary by its role when no package name is declared", async () => {
		await withTempDir("planner-moved-primary-role", async (directory) => {
			const baseRegistry = testRegistry([]);
			const registry: DefinitionRegistry<TestConfig> = {
				...baseRegistry,
				templates: baseRegistry.templates.map((template) => ({
					...template,
					contribute: () => [
						ensureAppModule("web", "apps/web", {
							framework: "nextjs",
							template: { id: "nextjs/base", version: 1 },
							slots: { layout: "app/layout.tsx" },
							role: "primary",
						}),
						ensureAppModule("admin", "apps/admin", {
							framework: "nextjs",
							template: { id: "nextjs/base", version: 1 },
							slots: { layout: "app/layout.tsx" },
						}),
						surfaceText(ensuredModuleTarget("web"), "layout", "web-layout"),
						surfaceText(ensuredModuleTarget("admin"), "layout", "admin-layout"),
					],
				})),
			};

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));
			await rename(join(directory, "apps/web"), join(directory, "apps/site"));

			const plan = await Effect.runPromise(
				planInstalledEffect(directory, { web: "nextjs" }, [], registry),
			);

			expect(
				Object.values(plan.manifest.modules)
					.map((module) => module.root)
					.sort(),
			).toEqual(["apps/admin", "apps/site"]);

			expect(
				plan.writes.find((write) => write.path === "apps/site/app/layout.tsx")
					?.content,
			).toBe("web-layout");
		});
	});

	it("keeps multi-app template keys on their roots during adoption", async () => {
		await withTempDir("planner-multiple-web-apps", async (directory) => {
			const keyProbe = defineAddon<TestConfig>({
				id: "key-probe",
				name: "Key Probe",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "single",
				when: () => true,
				contribute: () => [
					leafTextFile(ensuredModuleTarget("web"), "key.txt", "primary-key\n"),
				],
			});

			const baseRegistry = testRegistry([keyProbe]);
			const registry: DefinitionRegistry<TestConfig> = {
				...baseRegistry,
				templates: baseRegistry.templates.map((template) => ({
					...template,
					contribute: () => [
						ensureAppModule("web", "apps/web", {
							framework: "nextjs",
							template: { id: "nextjs/base", version: 1 },
							slots: { layout: "app/layout.tsx" },
							role: "primary",
						}),
						ensureAppModule("admin", "apps/admin", {
							framework: "nextjs",
							template: { id: "nextjs/base", version: 1 },
							slots: { layout: "app/layout.tsx" },
						}),
						surfaceText(ensuredModuleTarget("web"), "layout", "web-layout"),
						surfaceText(ensuredModuleTarget("admin"), "layout", "admin-layout"),
					],
				})),
			};

			for (const [id, root] of [
				["aaaaa", "apps/admin"],
				["bbbbb", "apps/web"],
			] as const)
				await writeJson(join(directory, root, "forge.json"), {
					id,
					type: "app",
					framework: "nextjs",
					template: { id: "nextjs/base", version: 1 },
					slots: { layout: "app/layout.tsx" },
				});

			const plan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, registry),
			);

			expect(Object.keys(plan.manifest.modules)).toEqual(["aaaaa", "bbbbb"]);
			expect(plan.manifest.modules.bbbbb?.root).toBe("apps/web");
			expect(
				plan.writes.find((write) => write.path === "apps/web/key.txt")?.content,
			).toBe("primary-key\n");

			expect(
				plan.writes.some((write) => write.path === "apps/admin/key.txt"),
			).toBe(false);

			expect(
				plan.writes.find((write) => write.path === "apps/web/app/layout.tsx")
					?.content,
			).toBe("web-layout");

			expect(
				plan.writes.find((write) => write.path === "apps/admin/app/layout.tsx")
					?.content,
			).toBe("admin-layout");
		});
	});

	it("selects the discovered primary role before a compatible earlier app", async () => {
		await withTempDir("planner-primary-web-app", async (directory) => {
			const addon = defineAddon<TestConfig>({
				id: "integration",
				name: "Integration",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "single",
				compatibility: {
					app: { frameworks: ["nextjs"], requiredSlots: ["layout"] },
				},
				when: () => true,
				contribute: () => [],
			});

			const baseRegistry = testRegistry([addon]);
			const registry: DefinitionRegistry<TestConfig> = {
				...baseRegistry,
				templates: baseRegistry.templates.map((template) => ({
					...template,
					contribute: () => [],
				})),
			};

			await writeJson(join(directory, "apps/admin/forge.json"), {
				id: "aaaaa",
				type: "app",
				framework: "nextjs",
				template: { id: "nextjs/base", version: 1 },
				slots: { layout: "app/layout.tsx" },
			});

			await writeJson(join(directory, "apps/web/forge.json"), {
				id: "bbbbb",
				type: "app",
				framework: "nextjs",
				template: { id: "nextjs/base", version: 1 },
				slots: { layout: "app/layout.tsx" },
				role: "primary",
			});

			const plan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, registry),
			);

			expect(
				plan.manifest.installs.find(
					(install) => install.definitionId === "integration",
				)?.targets,
			).toEqual([{ kind: "module", moduleId: "bbbbb" }]);

			expect(
				plan.writes.find((write) => write.path === "apps/web/forge.json")
					?.content,
			).toContain('"role": "primary"');
		});
	});

	it.each([
		{ label: "on its root", root: "apps/web" },
		{ label: "after a move", root: "apps/site" },
	])(
		"drops the primary role $label once no secondary app remains",
		async ({ root }) => {
			await withTempDir("planner-primary-role-cleared", async (directory) => {
				const baseRegistry = testRegistry([]);
				const registry: DefinitionRegistry<TestConfig> = {
					...baseRegistry,
					templates: baseRegistry.templates.map((template) => ({
						...template,
						contribute: ({ config }) => [
							ensureAppModule("web", "apps/web", {
								framework: "nextjs",
								template: { id: "nextjs/base", version: 1 },
								slots: { layout: "app/layout.tsx" },
								...(config.dual === true ? { role: "primary" as const } : {}),
							}),
							surfaceJson(ensuredModuleTarget("web"), "packageJson", {
								name: "@acme/web",
							}),
							surfaceText(ensuredModuleTarget("web"), "layout", "web-layout"),
						],
					})),
				};

				const createPlan = await Effect.runPromise(
					planCreateEffect(directory, { web: "nextjs", dual: true }, registry),
				);

				await Effect.runPromise(applyPlanEffect(directory, createPlan));

				if (root !== "apps/web")
					await rename(join(directory, "apps/web"), join(directory, root));

				const plan = await Effect.runPromise(
					planInstalledEffect(directory, { web: "nextjs" }, [], registry),
				);

				const marker = plan.writes.find(
					(write) => write.path === `${root}/forge.json`,
				)?.content;

				expect(marker).toBeDefined();
				expect(marker).not.toContain('"role"');
			});
		},
	);

	it("keeps a discovered role on a clone and clears it on the declared instance", () => {
		const discovered = {
			framework: "nextjs",
			id: "adopted-web",
			role: "primary",
			root: "apps/adopted",
			slots: { layout: "app/layout.tsx" },
			template: { id: "nextjs/base", version: 1 },
			type: "app",
		} satisfies DiscoveredModule;

		const ensure = ensureAppModule("web", "apps/web", {
			framework: "nextjs",
			template: { id: "nextjs/base", version: 1 },
			slots: { layout: "app/layout.tsx" },
		});

		expect(
			retargetAdoptedContribution(ensure, "web", discovered, "web:adopted-web"),
		).toMatchObject({ module: { role: "primary" } });

		expect(
			retargetAdoptedContribution(ensure, "web", discovered, "web"),
		).not.toMatchObject({ module: { role: "primary" } });
	});

	it("retargets adopted template contributions and preserves other targets", () => {
		const adopted = {
			framework: "nextjs",
			id: "adopted-web",
			root: "apps/adopted",
			slots: { layout: "app/layout.tsx" },
			template: { id: "nextjs/base", version: 1 },
			type: "app",
		} satisfies DiscoveredModule;

		const adoptedTarget = ensuredModuleTarget("web");

		expect(
			retargetAdoptedContribution(
				leafTextFile(
					adoptedTarget,
					slotPath(adoptedTarget, "layout"),
					"layout\n",
				),
				"web",
				adopted,
				"web:adopted-web",
			),
		).toMatchObject({
			path: {
				target: {
					_tag: "ResolvedModuleTarget",
					moduleId: "adopted-web",
				},
			},
			target: {
				_tag: "ResolvedModuleTarget",
				moduleRoot: "apps/adopted",
			},
		});

		const derived = derivedTextFile("SUMMARY.md", () => Effect.succeed(""));
		expect(
			retargetAdoptedContribution(derived, "web", adopted, "web:adopted-web"),
		).toBe(derived);

		const otherTarget = ensuredModuleTarget("other");
		expect(
			retargetAdoptedContribution(
				leafTextFile(
					projectTarget(),
					slotPath(otherTarget, "layout"),
					"other\n",
				),
				"web",
				adopted,
				"web:adopted-web",
			),
		).toMatchObject({ path: { target: otherTarget }, target: projectTarget() });

		expect(
			retargetAdoptedContribution(
				moduleCapabilities(adoptedTarget, ["ui"]),
				"web",
				adopted,
				"web:adopted-web",
			),
		).toMatchObject({
			target: { _tag: "ResolvedModuleTarget", moduleId: "adopted-web" },
		});

		expect(
			retargetAdoptedContribution(
				moduleCapabilities(
					moduleTarget({
						config: adopted,
						id: adopted.id,
						root: adopted.root,
					}),
					["ui"],
				),
				"web",
				adopted,
				"web:adopted-web",
			),
		).toMatchObject({
			target: { _tag: "ResolvedModuleTarget", moduleId: "adopted-web" },
		});
	});

	it("refuses to plan over a manifest that lists third party registries", async () => {
		await withTempDir("planner-registries", async (directory) => {
			await mkdir(join(directory, ".forge"), { recursive: true });
			await writeFile(
				join(directory, ".forge/manifest.json"),
				JSON.stringify({
					modules: {},
					registries: ["@acme/forge-registry"],
					schemaVersion: 1,
				}),
			);

			const error = await Effect.runPromise(
				Effect.flip(planInstalledEffect(directory, {}, [], testRegistry())),
			);

			expect(error).toMatchObject({
				_tag: "UnsupportedRegistries",
			});
		});
	});

	it("maps synchronous definition throws to typed generator failures", async () => {
		await withTempDir("planner-definition-throw", async (directory) => {
			const addon = defineAddon<TestConfig>({
				id: "throwing-addon",
				name: "Throwing Addon",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "single",
				when: () => true,
				contribute: () => {
					throw new Error("boom");
				},
			});

			const registry = defineRegistry({
				adapters: [],
				frameworks: [],
				templates: [],
				addons: [addon],
			});

			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, {}, registry),
			);

			const error = plannerFailure(exit);

			expect(error).toBeDefined();
			expect(error?.message).toBe("Planning throwing-addon failed: boom");
			expect(
				Exit.isFailure(exit) && Result.isFailure(Cause.findDefect(exit.cause)),
			).toBe(true);
		});
	});

	it.each(["sync", "async", "bundled"])(
		"preserves a %s definition refusal without a prefix",
		async (mode) => {
			await withTempDir("planner-refusal", async (directory) => {
				const message = "The test addon refuses this project.";
				const refusal =
					mode === "bundled"
						? { _tag: "Refusal", message }
						: new Refusal({ message });

				const addon = defineAddon<TestConfig>({
					id: "refusing-addon",
					name: "Refusing Addon",
					version: "0.1.0",
					category: "addon",
					exclusive: false,
					targetMode: "single",
					when: () => true,
					contribute: () => {
						if (mode === "async") return Promise.reject(refusal);
						throw refusal;
					},
				});

				const registry = defineRegistry({
					addons: [addon],
					adapters: [],
					frameworks: [],
					templates: [],
				});

				const exit = await Effect.runPromiseExit(
					planCreateEffect(directory, {}, registry),
				);

				const error = refusalFailure(exit);

				expect(error?.message).toBe(message);
			});
		},
	);

	it("accepts resolved Promise definition contributions", async () => {
		await withTempDir("planner-definition-promise", async (directory) => {
			const addon = defineAddon<TestConfig>({
				id: "promise-addon",
				name: "Promise Addon",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "single",
				when: () => true,
				contribute: () =>
					Promise.resolve([
						leafTextFile(
							projectTarget(),
							"promise.ts",
							"export const promised = true;\n",
						),
					]),
			});

			const registry = defineRegistry({
				adapters: [],
				frameworks: [],
				templates: [],
				addons: [addon],
			});

			const plan = await Effect.runPromise(
				planCreateEffect(directory, {}, registry),
			);

			expect(
				plan.writes.find((write) => write.path === "promise.ts")?.content,
			).toBe("export const promised = true;\n");
		});
	});

	it("maps rejected Promise definition contributions to typed generator failures", async () => {
		await withTempDir(
			"planner-definition-promise-rejection",
			async (directory) => {
				const cause = new Error("definition rejected");
				const addon = defineAddon<TestConfig>({
					id: "rejecting-promise-addon",
					name: "Rejecting Promise Addon",
					version: "0.1.0",
					category: "addon",
					exclusive: false,
					targetMode: "single",
					when: () => true,
					contribute: () => Promise.reject(cause),
				});

				const registry = defineRegistry({
					adapters: [],
					frameworks: [],
					templates: [],
					addons: [addon],
				});

				const exit = await Effect.runPromiseExit(
					planCreateEffect(directory, {}, registry),
				);

				const error = plannerFailure(exit);

				expect(error).toBeDefined();
				expect(error?.cause).toBe(cause);
				expect(error?.message).toBe(
					"Planning rejecting-promise-addon failed: definition rejected",
				);
			},
		);
	});

	it("maps synchronous adapter throws to typed generator failures", async () => {
		await withTempDir("planner-adapter-throw", async (directory) => {
			const framework = defineFramework({
				id: "nextjs",
				configFile: "next.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Next.js",
				sourceRoot: "",
				slots: ["layout"],
				tsconfigPreset: { content: {}, name: "nextjs" },
			});

			const template = defineTemplate<TestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: () => true,
				contribute: () => [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: { layout: "app/layout.tsx" },
					}),
				],
			});

			const addon = defineAddon<TestConfig>({
				id: "throwing-adapter",
				name: "Throwing Adapter",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "single",
				when: () => true,
				contribute: () => [],
			});

			const adapter = defineAdapter<TestConfig>({
				addon: "throwing-adapter",
				framework: "nextjs",
				contribute: () => {
					throw new Error("adapter exploded");
				},
			});

			const registry = defineRegistry({
				adapters: [adapter],
				frameworks: [framework],
				templates: [template],
				addons: [addon],
			});

			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, {}, registry),
			);

			const error = plannerFailure(exit);

			expect(error).toBeDefined();
			expect(error?.message).toBe(
				"Planning throwing-adapter for apps/web failed: adapter exploded",
			);

			expect(
				Exit.isFailure(exit) && Result.isFailure(Cause.findDefect(exit.cause)),
			).toBe(true);
		});
	});

	it("reconstructs legacy empty installs and retracts inactive ensured modules", async () => {
		await withTempDir("planner-legacy-installs", async (directory) => {
			const registry = testRegistry();
			const createConfig: TestConfig = { ui: true, web: "nextjs" };
			const updateConfig: TestConfig = { web: "nextjs" };

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, createConfig, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			const moduleRecords = (
				await readJson<{ modules: Record<string, ModuleRecord> }>(
					`${directory}/.forge/manifest.json`,
				)
			).modules;

			const uiModuleId = moduleIdByRoot(moduleRecords, "packages/ui");
			const webModuleId = moduleIdByRoot(moduleRecords, "apps/web");

			expect(uiModuleId).toBeDefined();
			expect(webModuleId).toBeDefined();
			if (!uiModuleId || !webModuleId) throw new Error("Missing Module Ids");

			expect(createPlan.manifest.installs).toEqual([
				{
					definitionId: "ui",
					targets: [{ kind: "module", moduleId: webModuleId }],
				},
			]);

			expect(
				createPlan.lockfile.artifacts[
					`module:${uiModuleId}:file:packages/ui/forge.json`
				],
			).toMatchObject({
				definitionIds: ["ui"],
				kind: "file",
				path: "packages/ui/forge.json",
			});

			expect(
				createPlan.lockfile.artifacts[
					`module:${uiModuleId}:file:packages/ui/src/lib/utils.ts`
				],
			).toMatchObject({
				definitionIds: ["ui"],
				kind: "file",
				path: "packages/ui/src/lib/utils.ts",
			});

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(directory, updateConfig, [], registry),
			);

			expect(updatePlan.manifest.installs).toEqual([]);
			expect(updatePlan.manifest.modules[uiModuleId]).toBeUndefined();
			expect(updatePlan.manifest.modules[webModuleId]).toBeDefined();
			expect([...updatePlan.removals].sort()).toEqual([
				"packages/ui/forge.json",
				"packages/ui/src/lib/utils.ts",
			]);

			expect(
				updatePlan.writes.some(
					(write) => moduleBucketId(write.target) === uiModuleId,
				),
			).toBe(false);

			expect(
				updatePlan.writes.some((write) => write.path === "apps/web/forge.json"),
			).toBe(true);
		});
	});

	it("evaluates definitions on the resolved config and persists the input", async () => {
		await withTempDir("planner-resolved-config", async (directory) => {
			interface ResolvedTestConfig extends TestConfig {
				readonly slug: string;
			}

			const resolvedConfigs: ResolvedTestConfig[] = [];
			const template = defineTemplate<ResolvedTestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.slug === "my-app",
				contribute: ({ config }) => [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: { layout: "app/layout.tsx" },
					}),
					surfaceText(ensuredModuleTarget("web"), "layout", config.slug),
				],
			});

			const registry: DefinitionRegistry<ResolvedTestConfig, TestConfig> = {
				...defineRegistry({
					frameworks: testRegistry().frameworks,
					templates: [template],
					addons: [],
				}),
				resolveConfig: (input) => {
					const resolved = { ...input, slug: "my-app" };
					resolvedConfigs.push(resolved);
					return resolved;
				},
			};

			const input: TestConfig = { web: "nextjs" };
			const plan = await Effect.runPromise(
				Effect.flatMap(Planner, (planner) =>
					planner.planCreate(directory, input, registry, {}),
				).pipe(Effect.provide(coreLayer)),
			);

			expect(resolvedConfigs).toHaveLength(1);
			expect(
				plan.writes.find((write) => write.path === "apps/web/app/layout.tsx")
					?.content,
			).toBe("my-app");

			expect(plan.manifest.config).toEqual({ web: "nextjs" });
		});
	});

	it("activates only the dependency alternative the config selects", async () => {
		await withTempDir("planner-dependency-alternatives", async (directory) => {
			const plan = await Effect.runPromise(
				planCreateEffect(
					directory,
					{ auth: true, orm: "a" },
					alternativesRegistry(),
				),
			);

			const client = plan.writes.find(
				(write) => write.path === "packages/db/src/client.ts",
			);

			expect(client?.content).toBe('export const orm = "a";\n');

			const authFile = plan.writes.find(
				(write) => write.path === "packages/auth/src/index.ts",
			);

			expect(authFile?.content).toBe("export const auth = true;\n");
		});
	});

	it("resolves an active same-category template dependency alternative", async () => {
		await withTempDir(
			"planner-template-dependency-alternatives",
			async (directory) => {
				const plan = await Effect.runPromise(
					planCreateEffect(
						directory,
						{ rpc: "trpc", web: "nextjs" },
						templateDependencyRegistry(true),
					),
				);

				expect(plan.writes.some((write) => write.path === "rpc.ts")).toBe(true);
			},
		);
	});

	it("fails when a single template dependency is inactive", async () => {
		await withTempDir(
			"planner-template-dependency-inactive",
			async (directory) => {
				const exit = await Effect.runPromiseExit(
					planCreateEffect(
						directory,
						{ rpc: "trpc", web: "nextjs" },
						templateDependencyRegistry(false),
					),
				);

				const error = plannerFailure(exit);

				expect(error?.message).toBe(
					"This project's choices leave out tanstack/base, which rpc needs.",
				);
			},
		);
	});

	it("fails when no dependency alternative is active", async () => {
		await withTempDir("planner-dependency-inactive", async (directory) => {
			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, { auth: true }, alternativesRegistry()),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"This project's choices leave out orm-a, which auth needs.",
			);
		});
	});

	it("fails when a single-target addon is installed into multiple modules", async () => {
		await withTempDir("planner-single-target", async (directory) => {
			await writeJson(`${directory}/apps/web/forge.json`, {
				id: "abcde",
				type: "app",
				framework: "nextjs",
				template: { id: "nextjs/base", version: 1 },
				slots: { layout: "app/layout.tsx" },
			});

			await writeJson(`${directory}/apps/admin/forge.json`, {
				id: "fghij",
				type: "app",
				framework: "nextjs",
				template: { id: "nextjs/base", version: 1 },
				slots: { layout: "app/layout.tsx" },
			});

			const exit = await Effect.runPromiseExit(
				planInstalledEffect(
					directory,
					{ web: "nextjs" },
					[
						{
							definitionId: "ui",
							targets: [
								{ kind: "module", moduleId: "abcde" },
								{ kind: "module", moduleId: "fghij" },
							],
						},
					],
					testRegistry(),
				),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"Only one module can take ui, but apps/web and apps/admin are selected.",
			);
		});
	});

	it("allows installed addons when the app template version is stale", async () => {
		await withTempDir("planner-installed-stale-template", async (directory) => {
			await writeJson(`${directory}/apps/web/forge.json`, {
				id: "abcde",
				type: "app",
				framework: "nextjs",
				template: { id: "nextjs/base", version: 1 },
				slots: { layout: "app/layout.tsx" },
			});

			const plan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					{ ui: true, web: "nextjs" },
					[
						{
							definitionId: "ui",
							targets: [{ kind: "module", moduleId: "abcde" }],
						},
					],
					testRegistry([], 2),
				),
			);

			expect(
				plan.writes.some(
					(write) => write.path === "packages/ui/src/lib/utils.ts",
				),
			).toBe(true);
		});
	});

	it("resolves dependency alternatives on the installed path", async () => {
		await withTempDir("planner-installed-alternatives", async (directory) => {
			const registry = alternativesRegistry();
			const config: TestConfig = { auth: true, orm: "a" };

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, config, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			const installedPlan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					config,
					[
						{ definitionId: "auth", targets: [{ kind: "project" }] },
						{ definitionId: "orm-a", targets: [{ kind: "project" }] },
					],
					registry,
				),
			);

			const client = installedPlan.writes.find(
				(write) => write.path === "packages/db/src/client.ts",
			);

			expect(client?.content).toBe('export const orm = "a";\n');

			const authFile = installedPlan.writes.find(
				(write) => write.path === "packages/auth/src/index.ts",
			);

			expect(authFile?.content).toBe("export const auth = true;\n");

			expect(Object.keys(installedPlan.manifest.modules).sort()).toEqual(
				Object.keys(createPlan.manifest.modules).sort(),
			);

			expect(installedPlan.removals).toEqual([]);
		});
	});

	it("fails the installed path when no dependency alternative is active", async () => {
		await withTempDir("planner-installed-inactive", async (directory) => {
			const exit = await Effect.runPromiseExit(
				planInstalledEffect(
					directory,
					{ auth: true },
					[{ definitionId: "auth", targets: [{ kind: "project" }] }],
					alternativesRegistry(),
				),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"This project's choices leave out orm-a, which auth needs.",
			);
		});
	});

	// runAdd guards exclusivity before planning; this pins the planner's backstop.
	it("fails with the leaf file backstop when conflicting addons are installed together", async () => {
		await withTempDir("planner-leaf-conflict", async (directory) => {
			const exit = await Effect.runPromiseExit(
				planInstalledEffect(
					directory,
					{ orm: "a" },
					[
						{ definitionId: "orm-a", targets: [{ kind: "project" }] },
						{ definitionId: "orm-b", targets: [{ kind: "project" }] },
					],
					alternativesRegistry(),
				),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"packages/db/src/client.ts is written by both orm-a and orm-b.",
			);

			expect(error?.path).toBe("packages/db/src/client.ts");
		});
	});

	it("deduplicates identical leaf files from the same definition", async () => {
		await withTempDir("planner-leaf-deduplicate", async (directory) => {
			const duplicate = defineAddon<TestConfig>({
				id: "duplicate",
				name: "Duplicate",
				version: "0.1.0",
				category: "tooling",
				exclusive: false,
				targetMode: "single",
				when: (config) => config.audit === true,
				contribute: () => [
					leafTextFile(projectTarget(), "duplicate.txt", "same\n"),
					leafTextFile(projectTarget(), "duplicate.txt", "same\n"),
				],
			});

			const registry = defineRegistry({
				adapters: [],
				addons: [duplicate],
				frameworks: [],
				templates: [],
			});

			const plan = await Effect.runPromise(
				planCreateEffect(directory, { audit: true }, registry),
			);

			expect(
				plan.writes.filter((write) => write.path === "duplicate.txt"),
			).toHaveLength(1);
		});
	});

	it("merges shared ensured modules and keeps them while a definition remains", async () => {
		await withTempDir("planner-shared-module", async (directory) => {
			const registry = sharedModuleRegistry();

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { logs: true, metrics: true }, registry),
			);

			const telemetryId = moduleIdByRoot(
				createPlan.manifest.modules,
				"packages/telemetry",
			);

			expect(telemetryId).toBeDefined();
			if (!telemetryId) throw new Error("Missing Telemetry Module");

			expect(createPlan.manifest.modules[telemetryId]?.definitionIds).toEqual([
				"logs",
				"metrics",
			]);

			const createForge = createPlan.writes.find(
				(write) => write.path === "packages/telemetry/forge.json",
			);

			expect(createForge).toBeDefined();
			if (!createForge) throw new Error("Missing Telemetry Config Write");

			const createConfig = decodePackageConfig(createForge.content);

			expect([...createConfig.capabilities].sort()).toEqual([
				"logs",
				"metrics",
			]);

			expect(createConfig.slots).toEqual({
				client: "src/client.ts",
				provider: "src/provider.ts",
			});

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			const removalPlan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					{ logs: true },
					[{ definitionId: "logs", targets: [{ kind: "project" }] }],
					registry,
				),
			);

			expect(removalPlan.manifest.modules[telemetryId]).toBeDefined();
			expect(removalPlan.manifest.modules[telemetryId]?.definitionIds).toEqual([
				"logs",
			]);

			expect(removalPlan.removals).toEqual([
				"packages/telemetry/src/metrics.ts",
			]);

			expect(
				removalPlan.writes.some(
					(write) => write.path === "packages/telemetry/src/logs.ts",
				),
			).toBe(true);

			const survivorForge = removalPlan.writes.find(
				(write) => write.path === "packages/telemetry/forge.json",
			);

			expect(survivorForge).toBeDefined();
			if (!survivorForge) throw new Error("Missing Survivor Config Write");

			const survivorConfig = decodePackageConfig(survivorForge.content);

			expect([...survivorConfig.capabilities]).toEqual(["logs"]);
			expect(survivorConfig.slots).toEqual({ client: "src/client.ts" });
		});
	});

	it("adopts a renamed module root instead of recreating it", async () => {
		await withTempDir("planner-renamed-root", async (directory) => {
			const registry = sharedModuleRegistry();
			const installs: InstallRecord[] = [
				{ definitionId: "logs", targets: [{ kind: "project" }] },
			];

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { logs: true }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			const telemetryId = moduleIdByRoot(
				createPlan.manifest.modules,
				"packages/telemetry",
			);

			expect(telemetryId).toBeDefined();
			if (!telemetryId) throw new Error("Missing Telemetry Module");

			await rename(
				join(directory, "packages/telemetry"),
				join(directory, "packages/observability"),
			);

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(directory, { logs: true }, installs, registry),
			);

			expect(Object.keys(updatePlan.manifest.modules)).toEqual([telemetryId]);
			expect(updatePlan.manifest.modules[telemetryId]?.root).toBe(
				"packages/observability",
			);

			expect(
				updatePlan.writes.some(
					(write) => write.path === "packages/observability/forge.json",
				),
			).toBe(true);

			expect(
				updatePlan.writes.some(
					(write) => write.path === "packages/observability/src/logs.ts",
				),
			).toBe(true);

			expect(
				updatePlan.writes.some((write) =>
					write.path.startsWith("packages/telemetry/"),
				),
			).toBe(false);
		});
	});

	it("adopts a renamed app module root", async () => {
		await withTempDir("planner-renamed-app", async (directory) => {
			const registry = testRegistry();

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			const webId = moduleIdByRoot(createPlan.manifest.modules, "apps/web");

			expect(webId).toBeDefined();
			if (!webId) throw new Error("Missing Web Module");

			await rename(join(directory, "apps/web"), join(directory, "apps/site"));

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(directory, { web: "nextjs" }, [], registry),
			);

			expect(Object.keys(updatePlan.manifest.modules)).toEqual([webId]);
			expect(updatePlan.manifest.modules[webId]?.root).toBe("apps/site");
			expect(
				updatePlan.writes.some(
					(write) => write.path === "apps/site/app/layout.tsx",
				),
			).toBe(true);

			expect(
				updatePlan.writes.some((write) => write.path.startsWith("apps/web/")),
			).toBe(false);
		});
	});

	it("preserves a moved slot path through replanning", async () => {
		await withTempDir("planner-moved-slot", async (directory) => {
			const registry = sharedModuleRegistry();
			const installs: InstallRecord[] = [
				{ definitionId: "logs", targets: [{ kind: "project" }] },
			];

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { logs: true }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			const configPath = join(directory, "packages/telemetry/forge.json");
			const onDisk = await readJson<{ slots: Record<string, string> }>(
				configPath,
			);

			await writeJson(configPath, {
				...onDisk,
				slots: { ...onDisk.slots, client: "src/moved/client.ts" },
			});

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(directory, { logs: true }, installs, registry),
			);

			const forgeWrite = updatePlan.writes.find(
				(write) => write.path === "packages/telemetry/forge.json",
			);

			expect(forgeWrite).toBeDefined();
			if (!forgeWrite) throw new Error("Missing Telemetry Config Write");

			expect(decodePackageConfig(forgeWrite.content).slots).toEqual({
				client: "src/moved/client.ts",
			});
		});
	});

	it("keeps moved slot paths for every ensure of a shared module", async () => {
		await withTempDir("planner-shared-moved-slot", async (directory) => {
			const registry = sharedModuleRegistry();
			const installs: InstallRecord[] = [
				{ definitionId: "logs", targets: [{ kind: "project" }] },
				{ definitionId: "metrics", targets: [{ kind: "project" }] },
			];

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { logs: true, metrics: true }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			const configPath = join(directory, "packages/telemetry/forge.json");
			const onDisk = await readJson<{ slots: Record<string, string> }>(
				configPath,
			);

			await writeJson(configPath, {
				...onDisk,
				slots: { ...onDisk.slots, provider: "src/custom/provider.ts" },
			});

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					{ logs: true, metrics: true },
					installs,
					registry,
				),
			);

			const forgeWrite = updatePlan.writes.find(
				(write) => write.path === "packages/telemetry/forge.json",
			);

			expect(forgeWrite).toBeDefined();
			if (!forgeWrite) throw new Error("Missing Telemetry Config Write");

			expect(decodePackageConfig(forgeWrite.content).slots).toEqual({
				client: "src/client.ts",
				provider: "src/custom/provider.ts",
			});
		});
	});

	it("leaves renamed modules owned by other definitions alone", async () => {
		await withTempDir("planner-adoption-ownership", async (directory) => {
			const registry = ownershipRegistry();

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { audit: true }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			const auditId = moduleIdByRoot(
				createPlan.manifest.modules,
				"packages/audit",
			);

			expect(auditId).toBeDefined();
			if (!auditId) throw new Error("Missing Audit Module");

			await rename(
				join(directory, "packages/audit"),
				join(directory, "packages/audit-renamed"),
			);

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					{ audit: true, logs: true },
					[
						{ definitionId: "logs", targets: [{ kind: "project" }] },
						{ definitionId: "audit", targets: [{ kind: "project" }] },
					],
					registry,
				),
			);

			const roots = Object.values(updatePlan.manifest.modules)
				.map((record) => record.root)
				.sort();

			expect(roots).toEqual(["packages/audit-renamed", "packages/telemetry"]);
			expect(updatePlan.manifest.modules[auditId]?.root).toBe(
				"packages/audit-renamed",
			);

			expect(updatePlan.manifest.modules[auditId]?.definitionIds).toEqual([
				"audit",
			]);
		});
	});

	it("heals a deleted sibling module without stealing the survivor", async () => {
		await withTempDir("planner-sibling-heal", async (directory) => {
			const registry = siblingRegistry();
			const installs: InstallRecord[] = [
				{ definitionId: "dual", targets: [{ kind: "project" }] },
			];

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { dual: true }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			await rm(join(directory, "packages/one"), {
				force: true,
				recursive: true,
			});

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(directory, { dual: true }, installs, registry),
			);

			const roots = Object.values(updatePlan.manifest.modules)
				.map((record) => record.root)
				.sort();

			expect(roots).toEqual(["packages/one", "packages/two"]);
			expect(
				updatePlan.writes.some(
					(write) => write.path === "packages/one/src/one.ts",
				),
			).toBe(true);
		});
	});

	it("falls back to fresh modules when adoption is ambiguous", async () => {
		await withTempDir("planner-ambiguous-adoption", async (directory) => {
			const registry = siblingRegistry();
			const installs: InstallRecord[] = [
				{ definitionId: "dual", targets: [{ kind: "project" }] },
			];

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { dual: true }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			await rename(
				join(directory, "packages/one"),
				join(directory, "packages/one-moved"),
			);

			await rename(
				join(directory, "packages/two"),
				join(directory, "packages/two-moved"),
			);

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(directory, { dual: true }, installs, registry),
			);

			const roots = Object.values(updatePlan.manifest.modules)
				.map((record) => record.root)
				.sort();

			expect(roots).toEqual([
				"packages/one",
				"packages/one-moved",
				"packages/two",
				"packages/two-moved",
			]);
		});
	});

	it("applies replanned leaf content after a module rename", async () => {
		await withTempDir("planner-rename-content", async (directory) => {
			const installs: InstallRecord[] = [
				{ definitionId: "logs", targets: [{ kind: "project" }] },
			];

			const createPlan = await Effect.runPromise(
				planCreateEffect(
					directory,
					{ logs: true },
					versionedRegistry("export const logs = 1;\n"),
				),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			await rename(
				join(directory, "packages/telemetry"),
				join(directory, "packages/observability"),
			);

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					{ logs: true },
					installs,
					versionedRegistry("export const logs = 2;\n"),
				),
			);

			await Effect.runPromise(applyPlanEffect(directory, updatePlan));

			expect(
				await readFile(
					join(directory, "packages/observability/src/logs.ts"),
					"utf-8",
				),
			).toBe("export const logs = 2;\n");
		});
	});

	it("rejects user edits to a moved managed file", async () => {
		await withTempDir("planner-rename-edited", async (directory) => {
			const installs: InstallRecord[] = [
				{ definitionId: "logs", targets: [{ kind: "project" }] },
			];

			const createPlan = await Effect.runPromise(
				planCreateEffect(
					directory,
					{ logs: true },
					versionedRegistry("export const logs = 1;\n"),
				),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));

			await rename(
				join(directory, "packages/telemetry"),
				join(directory, "packages/observability"),
			);

			await writeText(
				join(directory, "packages/observability/src/logs.ts"),
				"user edit\n",
			);

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					{ logs: true },
					installs,
					versionedRegistry("export const logs = 2;\n"),
				),
			);

			const exit = await Effect.runPromiseExit(
				applyPlanEffect(directory, updatePlan),
			);

			expect(Exit.isFailure(exit)).toBe(true);
			if (!Exit.isFailure(exit)) throw new Error("Missing Apply Failure");

			const failure = Cause.findErrorOption(exit.cause);
			expect(Option.isSome(failure)).toBe(true);
			expect(Option.getOrThrow(failure)).toMatchObject({
				_tag: "ApplyRefused",
				message:
					"Forge cannot safely update these files:\npackages/observability/src/logs.ts was modified after Forge last managed it.",
				path: "packages/observability/src/logs.ts",
			});

			expect(
				await readFile(
					join(directory, "packages/observability/src/logs.ts"),
					"utf-8",
				),
			).toBe("user edit\n");
		});
	});

	it("fails when ensured package modules disagree on template", async () => {
		await withTempDir("planner-package-conflict", async (directory) => {
			const registry = ensureConflictRegistry(
				ensurePackageModule("telemetry", "packages/telemetry", {
					packageType: "library",
					template: { id: "telemetry", version: 1 },
					capabilities: [],
					slots: {},
				}),
				ensurePackageModule("telemetry", "packages/telemetry", {
					packageType: "library",
					template: { id: "telemetry", version: 2 },
					capabilities: [],
					slots: {},
				}),
			);

			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, {}, registry),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"packages/telemetry is declared by first and by second with a different package type or template.",
			);

			expect(error?.path).toBe("packages/telemetry");
		});
	});

	it("fails when ensured app modules disagree on template", async () => {
		await withTempDir("planner-app-conflict", async (directory) => {
			const registry = ensureConflictRegistry(
				ensureAppModule("web", "apps/web", {
					framework: "nextjs",
					template: { id: "base", version: 1 },
					slots: {},
				}),
				ensureAppModule("web", "apps/web", {
					framework: "nextjs",
					template: { id: "base", version: 2 },
					slots: {},
				}),
			);

			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, {}, registry),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"apps/web is declared by first and by second with a different framework or template.",
			);

			expect(error?.path).toBe("apps/web");
		});
	});

	it("fails when ensured module types disagree at one root", async () => {
		await withTempDir("planner-type-conflict", async (directory) => {
			const registry = ensureConflictRegistry(
				ensureAppModule("web", "apps/web", {
					framework: "nextjs",
					template: { id: "base", version: 1 },
					slots: {},
				}),
				ensurePackageModule("web", "apps/web", {
					packageType: "library",
					template: { id: "base", version: 1 },
					capabilities: [],
					slots: {},
				}),
			);

			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, {}, registry),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"apps/web is an app for first, but second declares it as a package.",
			);

			expect(error?.path).toBe("apps/web");
		});
	});

	it("fails when an install record references a missing definition", async () => {
		await withTempDir("planner-definition-missing", async (directory) => {
			const exit = await Effect.runPromiseExit(
				planInstalledEffect(
					directory,
					{ web: "nextjs" },
					[{ definitionId: "ghost", targets: [] }],
					testRegistry(),
				),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"This project installs ghost, which this version of Forge doesn't have.",
			);
		});
	});

	it("routes contributions across project, ensured, and template targets", async () => {
		await withTempDir("planner-target-arms", async (directory) => {
			const theme = defineAddon<TestConfig>({
				id: "theme",
				name: "Theme",
				version: "0.1.0",
				category: "style",
				exclusive: false,
				targetMode: "single",
				compatibility: {
					app: {
						frameworks: ["nextjs"],
						requiredSlots: ["layout"],
					},
				},
				when: (config) => config.theme === true,
				contribute: () => [
					leafTextFile(
						projectTarget(),
						"theme.config.ts",
						"export const theme = true;\n",
					),
					surfaceText(ensuredModuleTarget("web"), "layout", "themed-layout", {
						priority: 1,
					}),
					moduleCapabilities(templateModuleTarget("ui", 1), ["theme"]),
				],
			});

			const plan = await Effect.runPromise(
				planCreateEffect(
					directory,
					{ theme: true, ui: true, web: "nextjs" },
					testRegistry([theme]),
				),
			);

			const webModuleId = moduleIdByRoot(plan.manifest.modules, "apps/web");
			const uiModuleId = moduleIdByRoot(plan.manifest.modules, "packages/ui");

			expect(webModuleId).toBeDefined();
			expect(uiModuleId).toBeDefined();
			if (!webModuleId || !uiModuleId) throw new Error("Missing Module Ids");

			expect(plan.manifest.installs).toEqual([
				{
					definitionId: "ui",
					targets: [{ kind: "module", moduleId: webModuleId }],
				},
				{
					definitionId: "theme",
					targets: [{ kind: "module", moduleId: webModuleId }],
				},
			]);

			const layout = plan.writes.find(
				(write) => write.path === "apps/web/app/layout.tsx",
			);

			expect(layout).toMatchObject({
				content: "themed-layout",
				definitionIds: ["nextjs/base", "theme"],
				target: { kind: "module", moduleId: webModuleId },
			});

			const themeConfig = plan.writes.find(
				(write) => write.path === "theme.config.ts",
			);

			expect(themeConfig).toMatchObject({
				artifactId: "project:file:theme.config.ts",
				content: "export const theme = true;\n",
				target: { kind: "project" },
			});

			const uiForge = plan.writes.find(
				(write) => write.path === "packages/ui/forge.json",
			);

			expect(uiForge).toBeDefined();
			if (!uiForge) throw new Error("Missing UI Config Write");

			expect(decodePackageConfig(uiForge.content).capabilities).toEqual([
				"ui",
				"theme",
			]);

			expect(
				plan.lockfile.artifacts["project:file:theme.config.ts"],
			).toMatchObject({
				definitionIds: ["theme"],
				kind: "file",
				path: "theme.config.ts",
			});
		});
	});

	it("executes adapters for compatible modules and honors target predicates", async () => {
		await withTempDir("planner-adapter-targets", async (directory) => {
			const framework = defineFramework({
				id: "nextjs",
				configFile: "next.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Next.js",
				sourceRoot: "",
				slots: ["integration"],
				tsconfigPreset: { content: {}, name: "nextjs" },
			});

			const template = defineTemplate<TestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "nextjs",
				contribute: () => [
					ensureAppModule("first", "apps/first", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: { integration: "src/first.ts" },
					}),
					ensureAppModule("second", "apps/second", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: { integration: "src/second.ts" },
					}),
				],
			});

			const addon = defineAddon<TestConfig>({
				id: "integration",
				name: "Integration",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "multiple",
				when: () => true,
				contribute: () => [],
			});

			const adapter = defineAdapter<TestConfig>({
				addon: "integration",
				framework: "nextjs",
				requiredSlots: ["integration"],
				contribute: (context) => [
					leafTextFile(
						moduleTarget(context.module),
						"adapter.txt",
						`${context.framework.id}:${context.module.root}:${context.slots.integration}\n`,
					),
				],
			});

			const filteredAddon = defineAddon<TestConfig>({
				id: "filtered-integration",
				name: "Filtered Integration",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "multiple",
				target: (_config, module) =>
					module.type === "app" && module.slots.integration === "src/second.ts",
				when: () => true,
				contribute: () => [],
			});

			const filteredAdapter = defineAdapter<TestConfig>({
				addon: "filtered-integration",
				framework: "nextjs",
				requiredSlots: ["integration"],
				contribute: (context) => [
					leafTextFile(
						moduleTarget(context.module),
						"filtered.txt",
						context.module.root,
					),
				],
			});

			const registry = defineRegistry({
				adapters: [adapter, filteredAdapter],
				frameworks: [framework],
				templates: [template],
				addons: [addon, filteredAddon],
			});

			const plan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, registry),
			);

			const adapterWrites = plan.writes.filter((write) =>
				write.path.endsWith("/adapter.txt"),
			);

			const install = plan.manifest.installs.find(
				(entry) => entry.definitionId === "integration",
			);

			expect(adapterWrites.map((write) => write.path).sort()).toEqual([
				"apps/first/adapter.txt",
				"apps/second/adapter.txt",
			]);

			expect(adapterWrites.map((write) => write.content).sort()).toEqual([
				"nextjs:apps/first:src/first.ts\n",
				"nextjs:apps/second:src/second.ts\n",
			]);

			expect(install?.targets).toHaveLength(2);
			expect(install?.targets.every((target) => target.kind === "module")).toBe(
				true,
			);

			expect(
				plan.writes.filter((write) => write.path.endsWith("/filtered.txt")),
			).toEqual([
				expect.objectContaining({
					content: "apps/second",
					path: "apps/second/filtered.txt",
				}),
			]);

			expect(
				plan.manifest.installs.find(
					(entry) => entry.definitionId === "filtered-integration",
				)?.targets,
			).toHaveLength(1);
		});
	});

	it("keeps unconstrained app compatibility when no adapter matches", async () => {
		await withTempDir("planner-unconstrained-app", async (directory) => {
			const solid = defineFramework({
				id: "solid",
				configFile: "vite.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Solid",
				sourceRoot: "",
				slots: ["integration"],
				tsconfigPreset: { content: {}, name: "solid" },
			});

			const template = defineTemplate<TestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "nextjs",
				contribute: () => [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: {},
					}),
				],
			});

			const addon = defineAddon<TestConfig>({
				id: "integration",
				name: "Integration",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "multiple",
				compatibility: { app: {} },
				when: () => true,
				contribute: () => [],
			});

			const adapter = defineAdapter<TestConfig>({
				addon: "integration",
				framework: "solid",
				contribute: () => [],
			});

			const registry = defineRegistry({
				adapters: [adapter],
				frameworks: [adapterGuardNextjs, solid],
				templates: [template],
				addons: [addon],
			});

			const plan = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs" }, registry),
			);

			expect(
				plan.manifest.installs.find(
					(install) => install.definitionId === "integration",
				)?.targets,
			).toEqual([
				{
					kind: "module",
					moduleId: moduleIdByRoot(plan.manifest.modules, "apps/web"),
				},
			]);
		});
	});

	it("keeps project and template contributions beside adapter output", async () => {
		await withTempDir("planner-full-overlap", async (directory) => {
			const nextjs = defineFramework({
				id: "nextjs",
				configFile: "next.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Next.js",
				sourceRoot: "",
				slots: ["integration"],
				tsconfigPreset: { content: {}, name: "nextjs" },
			});

			const solid = defineFramework({
				id: "solid",
				configFile: "vite.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Solid",
				sourceRoot: "",
				slots: ["integration"],
				tsconfigPreset: { content: {}, name: "solid" },
			});

			const template = defineTemplate<TestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "nextjs",
				contribute: (context) => [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: {},
					}),
					...(context.config.dual
						? [
								ensureAppModule("solid", "apps/solid", {
									framework: "solid",
									template: { id: "solid/base", version: 1 },
									slots: {},
								}),
							]
						: []),
					ensurePackageModule("ui", "packages/ui", {
						packageType: "library",
						template: { id: "ui", version: 1 },
						capabilities: ["ui"],
						slots: {},
					}),
				],
			});

			const addon = defineAddon<TestConfig>({
				id: "integration",
				name: "Integration",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "multiple",
				compatibility: { app: { frameworks: ["nextjs", "solid"] } },
				when: () => true,
				contribute: () => [
					leafTextFile(projectTarget(), "integration.config.ts", "generic\n"),
					surfaceDependencies(projectTarget(), "rootPackageJson", [
						{
							name: "integration-runtime",
							type: "dependencies",
							version: "1.0.0",
						},
					]),
					moduleCapabilities(templateModuleTarget("ui", 1), ["integration"]),
				],
			});

			const adapter = defineAdapter<TestConfig>({
				addon: "integration",
				framework: "nextjs",
				contribute: (context) => [
					leafTextFile(
						moduleTarget(context.module),
						"adapter.txt",
						"adapter\n",
					),
				],
			});

			const registry = defineRegistry({
				adapters: [adapter],
				frameworks: [nextjs, solid],
				templates: [template],
				addons: [addon],
			});

			const summarize = async (dual: boolean) => {
				const plan = await Effect.runPromise(
					planCreateEffect(directory, { dual, web: "nextjs" }, registry),
				);

				const rootPackageJson = plan.writes.find(
					(write) => write.path === "package.json",
				);

				const uiConfig = plan.writes.find(
					(write) => write.path === "packages/ui/forge.json",
				);

				return {
					capabilities: uiConfig
						? decodePackageConfig(uiConfig.content).capabilities
						: undefined,
					dependency: rootPackageJson
						? decodePackageJson(rootPackageJson.content).dependencies[
								"integration-runtime"
							]
						: undefined,
					adapterPaths: plan.writes
						.filter((write) => write.path.endsWith("/adapter.txt"))
						.map((write) => write.path),
					hasProjectFile: plan.writes.some(
						(write) => write.path === "integration.config.ts",
					),
				};
			};

			expect(await summarize(false)).toEqual({
				adapterPaths: ["apps/web/adapter.txt"],
				capabilities: ["ui", "integration"],
				dependency: "1.0.0",
				hasProjectFile: true,
			});

			expect(await summarize(true)).toEqual({
				adapterPaths: ["apps/web/adapter.txt"],
				capabilities: ["ui", "integration"],
				dependency: "1.0.0",
				hasProjectFile: true,
			});
		});
	});

	it("targets packages generically when an addon also has adapters", async () => {
		await withTempDir(
			"planner-package-target-with-adapter",
			async (directory) => {
				const solid = defineFramework({
					id: "solid",
					configFile: "vite.config.ts",
					buildOutputs: [],
					ignoreDirs: [],
					name: "Solid",
					sourceRoot: "",
					slots: ["integration"],
					tsconfigPreset: { content: {}, name: "solid" },
				});

				const template = defineTemplate<TestConfig>({
					id: "nextjs/base",
					framework: "nextjs",
					name: "Base",
					version: 1,
					category: "web",
					when: (config) => config.web === "nextjs",
					contribute: () => [
						ensureAppModule("web", "apps/web", {
							framework: "nextjs",
							template: { id: "nextjs/base", version: 1 },
							slots: {},
						}),
						ensurePackageModule("ui", "packages/ui", {
							packageType: "library",
							template: { id: "ui", version: 1 },
							capabilities: ["ui"],
							slots: {},
						}),
					],
				});

				const addon = defineAddon<TestConfig>({
					id: "integration",
					name: "Integration",
					version: "0.1.0",
					category: "addon",
					exclusive: false,
					targetMode: "multiple",
					compatibility: {
						app: { frameworks: ["nextjs"] },
						package: { capabilities: ["ui"] },
					},
					when: () => true,
					contribute: () => [],
				});

				const adapter = defineAdapter<TestConfig>({
					addon: "integration",
					framework: "solid",
					contribute: () => [],
				});

				const registry = defineRegistry({
					adapters: [adapter],
					frameworks: [adapterGuardNextjs, solid],
					templates: [template],
					addons: [addon],
				});

				const plan = await Effect.runPromise(
					planCreateEffect(directory, { web: "nextjs" }, registry),
				);

				expect(
					plan.manifest.installs.find(
						(install) => install.definitionId === "integration",
					)?.targets,
				).toEqual(
					["apps/web", "packages/ui"].map((root) => ({
						kind: "module",
						moduleId: moduleIdByRoot(plan.manifest.modules, root),
					})),
				);
			},
		);
	});

	it("applies adapter ensures to an adopted module root", async () => {
		await withTempDir("planner-adapter-adopted-module", async (directory) => {
			const framework = defineFramework({
				id: "nextjs",
				configFile: "next.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Next.js",
				sourceRoot: "",
				slots: ["layout"],
				tsconfigPreset: { content: {}, name: "nextjs" },
			});

			const template = defineTemplate<TestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "nextjs",
				contribute: () => [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: { layout: "app/layout.tsx" },
					}),
				],
			});

			const addon = defineAddon<TestConfig>({
				id: "ui",
				name: "UI",
				version: "0.1.0",
				category: "ui",
				exclusive: true,
				targetMode: "single",
				when: (config) => config.ui === true,
				contribute: () => [],
			});

			const adapter = defineAdapter<TestConfig>({
				addon: "ui",
				framework: "nextjs",
				contribute: () => [
					ensurePackageModule("ui", "packages/ui", {
						packageType: "library",
						template: { id: "ui", version: 1 },
						capabilities: ["ui"],
						slots: {
							postcssConfig: "postcss.config.mjs",
							styles: "src/styles.css",
						},
					}),
					leafTextFile(
						ensuredModuleTarget("ui"),
						"postcss.config.mjs",
						"export default {};\n",
					),
				],
			});

			const registry = defineRegistry({
				adapters: [adapter],
				frameworks: [framework],
				templates: [template],
				addons: [addon],
			});

			const createPlan = await Effect.runPromise(
				planCreateEffect(directory, { ui: true, web: "nextjs" }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, createPlan));
			await rename(
				join(directory, "packages/ui"),
				join(directory, "packages/design-system"),
			);

			const updatePlan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					{ ui: true, web: "nextjs" },
					createPlan.manifest.installs,
					registry,
				),
			);

			const roots = Object.values(updatePlan.manifest.modules).map(
				(record) => record.root,
			);

			expect(roots).toContain("packages/design-system");
			expect(roots).not.toContain("packages/ui");
			expect(
				updatePlan.writes.some(
					(write) => write.path === "packages/design-system/postcss.config.mjs",
				),
			).toBe(true);
		});
	});

	it("fails when an adapter module key is claimed by another root", async () => {
		await withTempDir(
			"planner-adapter-module-key-conflict",
			async (directory) => {
				const framework = defineFramework({
					id: "nextjs",
					configFile: "next.config.ts",
					buildOutputs: [],
					ignoreDirs: [],
					name: "Next.js",
					sourceRoot: "",
					slots: ["layout"],
					tsconfigPreset: { content: {}, name: "nextjs" },
				});

				const template = defineTemplate<TestConfig>({
					id: "nextjs/base",
					framework: "nextjs",
					name: "Base",
					version: 1,
					category: "web",
					when: (config) => config.web === "nextjs",
					contribute: () => [
						ensureAppModule("web", "apps/web", {
							framework: "nextjs",
							template: { id: "nextjs/base", version: 1 },
							slots: { layout: "app/layout.tsx" },
						}),
					],
				});

				const addon = defineAddon<TestConfig>({
					id: "ui",
					name: "UI",
					version: "0.1.0",
					category: "ui",
					exclusive: true,
					targetMode: "single",
					when: (config) => config.ui === true,
					contribute: () => [
						ensurePackageModule("ui", "packages/ui-base", {
							packageType: "library",
							template: { id: "ui", version: 1 },
							capabilities: ["ui"],
							slots: {},
						}),
					],
				});

				const adapter = defineAdapter<TestConfig>({
					addon: "ui",
					framework: "nextjs",
					contribute: () => [
						ensurePackageModule("ui", "packages/ui", {
							packageType: "library",
							template: { id: "ui", version: 1 },
							capabilities: ["ui"],
							slots: {},
						}),
					],
				});

				const registry = defineRegistry({
					adapters: [adapter],
					frameworks: [framework],
					templates: [template],
					addons: [addon],
				});

				const createPlan = await Effect.runPromise(
					planCreateEffect(directory, { ui: true, web: "nextjs" }, registry),
				);

				const uiId = moduleIdByRoot(
					createPlan.manifest.modules,
					"packages/ui-base",
				);

				expect(uiId).toBeDefined();
				if (!uiId) throw new Error("Missing UI Module");

				await Effect.runPromise(applyPlanEffect(directory, createPlan));
				await rename(
					join(directory, "packages/ui-base"),
					join(directory, "packages/design-system"),
				);

				const renamedPlan = await Effect.runPromise(
					planInstalledEffect(
						directory,
						{ ui: true, web: "nextjs" },
						createPlan.manifest.installs,
						registry,
					),
				);

				expect(renamedPlan.manifest.modules[uiId]?.root).toBe(
					"packages/design-system",
				);

				await Effect.runPromise(applyPlanEffect(directory, renamedPlan));
				const occupantId = uiId === "zzzzz" ? "yyyyy" : "zzzzz";
				await writeJson(join(directory, "packages/ui/forge.json"), {
					id: occupantId,
					type: "package",
					packageType: "library",
					template: { id: "ui", version: 1 },
					capabilities: ["ui"],
					slots: {},
				});

				const exit = await Effect.runPromiseExit(
					planInstalledEffect(
						directory,
						{ ui: true, web: "nextjs" },
						createPlan.manifest.installs,
						registry,
					),
				);

				const error = plannerFailure(exit);

				expect(error?.message).toBe(
					"packages/ui and packages/design-system both claim the ui module that ui declares.",
				);

				expect(error?.path).toBe("packages/ui");
			},
		);
	});

	it("validates an installed addon against each target module framework", async () => {
		await withTempDir(
			"planner-installed-target-framework",
			async (directory) => {
				const firstFramework = defineFramework({
					id: "first",
					configFile: "first.config.ts",
					buildOutputs: [],
					ignoreDirs: [],
					name: "First",
					sourceRoot: "",
					slots: ["integration"],
					tsconfigPreset: { content: {}, name: "first" },
				});

				const secondFramework = defineFramework({
					id: "second",
					configFile: "second.config.ts",
					buildOutputs: [],
					ignoreDirs: [],
					name: "Second",
					sourceRoot: "",
					slots: ["integration"],
					tsconfigPreset: { content: {}, name: "second" },
				});

				const firstTemplate = defineTemplate<TestConfig>({
					id: "first/base",
					framework: "first",
					name: "First Base",
					version: 1,
					category: "web",
					when: () => false,
					contribute: () => [],
				});

				const secondTemplate = defineTemplate<TestConfig>({
					id: "second/base",
					framework: "second",
					name: "Second Base",
					version: 1,
					category: "web",
					when: () => false,
					contribute: () => [],
				});

				const addon = defineAddon<TestConfig>({
					id: "integration",
					name: "Integration",
					version: "0.1.0",
					category: "addon",
					exclusive: false,
					targetMode: "single",
					when: () => false,
					contribute: () => [],
				});

				const adapter = defineAdapter<TestConfig>({
					addon: "integration",
					framework: "second",
					requiredSlots: ["integration"],
					contribute: (context) => [
						leafTextFile(
							moduleTarget(context.module),
							"adapter.txt",
							`${context.framework.name}\n`,
						),
					],
				});

				const registry = defineRegistry({
					adapters: [adapter],
					frameworks: [firstFramework, secondFramework],
					templates: [firstTemplate, secondTemplate],
					addons: [addon],
				});

				await writeJson(join(directory, "apps/first/forge.json"), {
					id: "aaaaa",
					type: "app",
					framework: "first",
					template: { id: "first/base", version: 1 },
					slots: { integration: "src/integration.ts" },
				});

				await writeJson(join(directory, "apps/second/forge.json"), {
					id: "bbbbb",
					type: "app",
					framework: "second",
					template: { id: "second/base", version: 1 },
					slots: { integration: "src/integration.ts" },
				});

				const plan = await Effect.runPromise(
					planInstalledEffect(
						directory,
						{},
						[
							{
								definitionId: "integration",
								targets: [{ kind: "module", moduleId: "bbbbb" }],
							},
						],
						registry,
					),
				);

				expect(
					plan.writes.find((write) => write.path === "apps/second/adapter.txt")
						?.content,
				).toBe("Second\n");
			},
		);
	});

	it("preserves narrowed addon scope when a compatible app is added", async () => {
		await withTempDir("planner-preserve-addon-scope", async (directory) => {
			const addon = defineAddon<TestConfig>({
				id: "integration",
				name: "Integration",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "multiple",
				compatibility: { app: { frameworks: ["nextjs"] } },
				when: () => true,
				contribute: () => [],
			});

			const template = defineTemplate<TestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "nextjs",
				contribute: ({ config }) => [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: {},
						...(config.dual ? { role: "primary" } : {}),
					}),
					...(config.dual
						? [
								ensureAppModule("admin", "apps/admin", {
									framework: "nextjs",
									template: { id: "nextjs/base", version: 1 },
									slots: {},
								}),
							]
						: []),
					...(config.audit
						? [
								ensureAppModule("site", "apps/site", {
									framework: "nextjs",
									template: { id: "nextjs/base", version: 1 },
									slots: {},
								}),
							]
						: []),
				],
			});

			const baseRegistry = testRegistry([addon]);
			const registry = defineRegistry({
				adapters: baseRegistry.adapters,
				addons: baseRegistry.addons,
				frameworks: baseRegistry.frameworks,
				templates: [template],
			});

			const created = await Effect.runPromise(
				planCreateEffect(directory, { web: "nextjs", dual: true }, registry),
			);

			await Effect.runPromise(applyPlanEffect(directory, created));

			const primaryId = moduleIdByRoot(created.manifest.modules, "apps/web");
			const narrowedInstalls = created.manifest.installs.map((install) => ({
				...install,
				targets: install.targets.filter(
					(target) => target.kind === "module" && target.moduleId === primaryId,
				),
			}));

			const installed = await Effect.runPromise(
				planInstalledWithSeedEffect(
					directory,
					{ web: "nextjs", dual: true, audit: true },
					narrowedInstalls,
					registry,
					{ additions: [{ framework: "nextjs", root: "apps/site" }] },
				),
			);

			expect(
				Object.values(installed.manifest.modules).map((module) => module.root),
			).toContain("apps/site");

			expect(installed.manifest.installs).toEqual(narrowedInstalls);
		});
	});

	describe("deleted template modules", () => {
		function lifecycleRegistry() {
			const nextjs = defineFramework({
				id: "nextjs",
				configFile: "next.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Next.js",
				sourceRoot: "",
				slots: ["page"],
				tsconfigPreset: { content: {}, name: "nextjs" },
			});

			const hono = defineFramework({
				id: "hono",
				configFile: "src/index.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Hono",
				sourceRoot: "src",
				slots: ["entry"],
				tsconfigPreset: { content: {}, name: "hono" },
			});

			const app = (key: string, role?: "primary") => [
				ensureAppModule(key, `apps/${key}`, {
					framework: "nextjs",
					template: { id: "nextjs/base", version: 1 },
					slots: {},
					...(role === undefined ? {} : { role }),
				}),
				leafTextFile(ensuredModuleTarget(key), "app/page.tsx", `${key}\n`),
				surfaceJson(ensuredModuleTarget(key), "packageJson", {
					name: `@acme/${key}`,
				}),
			];

			const web = defineTemplate<TestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "nextjs",
				contribute: ({ config }) => [
					...app("web", config.dual || config.audit ? "primary" : undefined),
					...(config.dual ? app("admin") : []),
					...(config.audit ? app("site") : []),
				],
			});

			const server = defineTemplate<TestConfig>({
				id: "hono/base",
				framework: "hono",
				name: "Hono",
				version: 1,
				category: "backend",
				when: (config) => config.backend === "hono",
				contribute: () => [
					ensureAppModule("server", "apps/server", {
						framework: "hono",
						template: { id: "hono/base", version: 1 },
						slots: {},
					}),
					leafTextFile(
						ensuredModuleTarget("server"),
						"src/index.ts",
						"export const server = true;\n",
					),
				],
			});

			return defineRegistry({
				addons: [],
				frameworks: [nextjs, hono],
				templates: [web, server],
			});
		}

		const plannedRoots = (plan: ProjectPlan) =>
			Object.values(plan.manifest.modules)
				.map((module) => module.root)
				.sort();

		const writesUnder = (plan: ProjectPlan, root: string) =>
			plan.writes.filter((write) => write.path.startsWith(`${root}/`));

		it("keeps a deleted backend absent without an addition", async () => {
			await withTempDir("planner-deleted-backend", async (directory) => {
				const registry = lifecycleRegistry();
				const config: TestConfig = { web: "nextjs", backend: "hono" };
				const created = await Effect.runPromise(
					planCreateEffect(directory, config, registry),
				);

				await Effect.runPromise(applyPlanEffect(directory, created));
				expect(plannedRoots(created)).toEqual(["apps/server", "apps/web"]);

				await rm(join(directory, "apps/server"), {
					force: true,
					recursive: true,
				});

				const updated = await Effect.runPromise(
					planInstalledEffect(directory, config, [], registry),
				);

				expect(plannedRoots(updated)).toEqual(["apps/web"]);
				expect(writesUnder(updated, "apps/server")).toEqual([]);
			});
		});

		it("drops template-targeted addon work for a deleted module", async () => {
			await withTempDir(
				"planner-deleted-template-target",
				async (directory) => {
					const base = lifecycleRegistry();
					const styling = defineAddon<TestConfig>({
						id: "styling",
						name: "Styling",
						version: "0.1.0",
						category: "style",
						exclusive: false,
						dependencies: [{ id: "hono/base", type: "template" }],
						targetMode: "single",
						compatibility: { app: { frameworks: ["hono"] } },
						when: (config) => config.theme === true,
						contribute: () => [
							moduleCapabilities(templateModuleTarget("hono/base", 1), [
								"styling",
							]),
							leafTextFile(
								ensuredModuleTarget("server"),
								"styles.css",
								"styles\n",
							),
						],
					});

					const registry = defineRegistry({
						addons: [styling],
						frameworks: base.frameworks,
						templates: base.templates,
					});

					const config: TestConfig = {
						backend: "hono",
						theme: true,
						web: "nextjs",
					};

					const created = await Effect.runPromise(
						planCreateEffect(directory, config, registry),
					);

					await Effect.runPromise(applyPlanEffect(directory, created));

					const present = await Effect.runPromise(
						planInstalledEffect(
							directory,
							config,
							created.manifest.installs,
							registry,
						),
					);

					expect(
						writesUnder(present, "apps/server").map((write) => write.path),
					).toContain("apps/server/styles.css");

					await rm(join(directory, "apps/server"), {
						force: true,
						recursive: true,
					});

					const updated = await Effect.runPromise(
						planInstalledEffect(
							directory,
							config,
							created.manifest.installs,
							registry,
						),
					);

					expect(plannedRoots(updated)).toEqual(["apps/web"]);
					expect(writesUnder(updated, "apps/server")).toEqual([]);
				},
			);
		});

		it("keeps a deleted sibling absent while its template still runs", async () => {
			await withTempDir("planner-deleted-sibling", async (directory) => {
				const registry = lifecycleRegistry();
				const created = await Effect.runPromise(
					planCreateEffect(directory, { web: "nextjs", dual: true }, registry),
				);

				await Effect.runPromise(applyPlanEffect(directory, created));
				await rm(join(directory, "apps/admin"), {
					force: true,
					recursive: true,
				});

				const updated = await Effect.runPromise(
					planInstalledEffect(
						directory,
						{ web: "nextjs", dual: true },
						[],
						registry,
					),
				);

				expect(plannedRoots(updated)).toEqual(["apps/web"]);
				expect(writesUnder(updated, "apps/admin")).toEqual([]);
				expect(
					writesUnder(updated, "apps/web").map((write) => write.path),
				).toContain("apps/web/app/page.tsx");
			});
		});

		it("creates only the added root when a sibling is also missing", async () => {
			await withTempDir("planner-addition-root", async (directory) => {
				const registry = lifecycleRegistry();
				const created = await Effect.runPromise(
					planCreateEffect(directory, { web: "nextjs", dual: true }, registry),
				);

				await Effect.runPromise(applyPlanEffect(directory, created));
				await rm(join(directory, "apps/admin"), {
					force: true,
					recursive: true,
				});

				const added = await Effect.runPromise(
					planInstalledWithSeedEffect(
						directory,
						{ web: "nextjs", dual: true, audit: true },
						[],
						registry,
						{ additions: [{ framework: "nextjs", root: "apps/site" }] },
					),
				);

				expect(plannedRoots(added)).toEqual(["apps/site", "apps/web"]);
				expect(writesUnder(added, "apps/admin")).toEqual([]);

				const restored = await Effect.runPromise(
					planInstalledWithSeedEffect(
						directory,
						{ web: "nextjs", dual: true },
						[],
						registry,
						{ additions: [{ framework: "nextjs", root: "apps/admin" }] },
					),
				);

				expect(plannedRoots(restored)).toEqual(["apps/admin", "apps/web"]);
			});
		});

		it("keeps a moved and renamed sibling that adoption resolves", async () => {
			await withTempDir("planner-moved-renamed", async (directory) => {
				const registry = lifecycleRegistry();
				const config: TestConfig = { web: "nextjs", dual: true };
				const created = await Effect.runPromise(
					planCreateEffect(directory, config, registry),
				);

				await Effect.runPromise(applyPlanEffect(directory, created));
				await mkdir(join(directory, "sites"));
				await rename(
					join(directory, "apps/admin"),
					join(directory, "sites/admin"),
				);

				await writeJson(join(directory, "sites/admin/package.json"), {
					name: "legacy-console",
				});

				const moved = await Effect.runPromise(
					planInstalledEffect(directory, config, [], registry),
				);

				expect(plannedRoots(moved)).toEqual(["apps/web", "sites/admin"]);
				expect(
					writesUnder(moved, "sites/admin").map((write) => write.path),
				).toContain("sites/admin/app/page.tsx");

				expect(
					moved.removals.filter((path) => path.startsWith("sites/admin/")),
				).toEqual([]);

				await Effect.runPromise(applyPlanEffect(directory, moved));

				const settled = await Effect.runPromise(
					planInstalledEffect(directory, config, [], registry),
				);

				expect(plannedRoots(settled)).toEqual(["apps/web", "sites/admin"]);
				expect(settled.removals).toEqual([]);
			});
		});

		it("selects a new framework only through an addition", async () => {
			await withTempDir("planner-addition-framework", async (directory) => {
				const registry = lifecycleRegistry();
				const created = await Effect.runPromise(
					planCreateEffect(directory, { web: "nextjs" }, registry),
				);

				await Effect.runPromise(applyPlanEffect(directory, created));

				const updated = await Effect.runPromise(
					planInstalledEffect(
						directory,
						{ web: "nextjs", backend: "hono" },
						[],
						registry,
					),
				);

				expect(plannedRoots(updated)).toEqual(["apps/web"]);

				const added = await Effect.runPromise(
					planInstalledWithSeedEffect(
						directory,
						{ web: "nextjs", backend: "hono" },
						[],
						registry,
						{ additions: [{ framework: "hono", root: "apps/server" }] },
					),
				);

				expect(plannedRoots(added)).toEqual(["apps/server", "apps/web"]);
			});
		});

		it.each([false, true])(
			"keys a starter group by module and definition, refusing a file in two groups: %s",
			async (duplicated) => {
				await withTempDir("planner-starter-group", async (directory) => {
					const layout = leafTextFile(
						ensuredModuleTarget("web"),
						"src/layout.tsx",
						"l\n",
					);

					const template = defineTemplate<TestConfig>({
						id: "nextjs/base",
						framework: "nextjs",
						name: "Base",
						version: 1,
						category: "web",
						when: () => true,
						contribute: () => [
							ensureAppModule("web", "apps/web", {
								framework: "nextjs",
								template: { id: "nextjs/base", version: 1 },
								slots: {},
							}),
							...starterGroup("design", {
								members: [
									layout,
									leafTextFile(
										ensuredModuleTarget("web"),
										"src/page.tsx",
										"p\n",
									),
								],
								companions: [
									leafTextFile(
										ensuredModuleTarget("web"),
										"src/page.test.ts",
										"t\n",
									),
								],
							}),
							...(duplicated
								? starterGroup("other", { members: [layout] })
								: []),
						],
					});

					const registry = defineRegistry({
						addons: [],
						frameworks: lifecycleRegistry().frameworks,
						templates: [template],
					});

					const created = await Effect.runPromise(
						Effect.exit(
							planCreateEffect(directory, { web: "nextjs" }, registry),
						),
					);

					if (duplicated) {
						expect(
							Exit.isFailure(created) && Cause.squash(created.cause),
						).toMatchObject({
							message:
								"apps/web/src/layout.tsx is written twice by nextjs/base, in two different ways.",
						});

						return;
					}

					if (Exit.isFailure(created)) throw Cause.squash(created.cause);

					const groups = Object.fromEntries(
						created.value.writes.flatMap((write) =>
							write.group === undefined ? [] : [[write.path, write.group]],
						),
					);

					const key = groups["apps/web/src/layout.tsx"]?.key;

					expect(key).toMatch(
						/^group:\["module:[^"]+","nextjs\/base","design"\]$/,
					);

					expect(groups).toEqual({
						"apps/web/src/layout.tsx": { key, companion: false },
						"apps/web/src/page.tsx": { key, companion: false },
						"apps/web/src/page.test.ts": { key, companion: true },
					});
				});
			},
		);

		it("threads removed roots and preserved leaf files into the plan", async () => {
			await withTempDir("planner-removed-roots", async (directory) => {
				const template = defineTemplate<TestConfig>({
					id: "nextjs/base",
					framework: "nextjs",
					name: "Base",
					version: 1,
					category: "web",
					when: () => true,
					contribute: () => [
						ensureAppModule("web", "apps/web", {
							framework: "nextjs",
							template: { id: "nextjs/base", version: 1 },
							slots: {},
						}),
						leafTextFile(
							ensuredModuleTarget("web"),
							"src/routeTree.gen.ts",
							"stub\n",
							{ update: "write-once" },
						),
						leafTextFile(ensuredModuleTarget("web"), "src/welcome.tsx", "w\n", {
							update: "starter",
						}),
						leafTextFile(ensuredModuleTarget("web"), "src/router.tsx", "r\n"),
					],
				});

				const registry = defineRegistry({
					addons: [],
					frameworks: lifecycleRegistry().frameworks,
					templates: [template],
				});

				const created = await Effect.runPromise(
					planCreateEffect(directory, { web: "nextjs" }, registry),
				);

				expect(
					created.writes
						.filter((write) => write.update === "write-once")
						.map((write) => write.path),
				).toEqual(["apps/web/src/routeTree.gen.ts"]);

				expect(
					Object.values(created.lockfile.artifacts)
						.filter((artifact) => artifact.update === "starter")
						.map((artifact) => artifact.path),
				).toEqual(["apps/web/src/welcome.tsx"]);

				await Effect.runPromise(applyPlanEffect(directory, created));

				const removed = await Effect.runPromise(
					planInstalledWithSeedEffect(
						directory,
						{ web: "nextjs" },
						[],
						registry,
						{ removedRoots: ["apps/admin"] },
					),
				);

				expect(removed.removedRoots).toEqual(["apps/admin"]);
			});
		});
	});

	it("stabilizes dependency adapter targets and output across shuffled discovery", async () => {
		const framework = defineFramework({
			id: "nextjs",
			configFile: "next.config.ts",
			buildOutputs: [],
			ignoreDirs: [],
			name: "Next.js",
			sourceRoot: "",
			slots: ["integration"],
			tsconfigPreset: { content: {}, name: "nextjs" },
		});

		const template = defineTemplate<TestConfig>({
			id: "nextjs/base",
			framework: "nextjs",
			name: "Base",
			version: 1,
			category: "web",
			when: () => false,
			contribute: () => [],
		});

		const integration = defineAddon<TestConfig>({
			id: "integration",
			name: "Integration",
			version: "0.1.0",
			category: "addon",
			exclusive: false,
			targetMode: "multiple",
			when: () => true,
			contribute: () => [],
		});

		const parent = defineAddon<TestConfig>({
			id: "parent",
			name: "Parent",
			version: "0.1.0",
			category: "addon",
			exclusive: false,
			dependencies: [{ id: "integration", type: "addon" }],
			targetMode: "single",
			when: () => false,
			contribute: () => [],
		});

		const adapter = defineAdapter<TestConfig>({
			addon: "integration",
			framework: "nextjs",
			requiredSlots: ["integration"],
			contribute: (context) => [
				leafTextFile(
					moduleTarget(context.module),
					"adapter.txt",
					`${context.module.root}\n`,
				),
			],
		});

		const registry = defineRegistry({
			adapters: [adapter],
			frameworks: [framework],
			templates: [template],
			addons: [integration, parent],
		});

		const moduleFixtures = [
			{
				id: "aaaaa",
				root: "apps/alpha",
			},
			{
				id: "zzzzz",
				root: "apps/zeta",
			},
		] as const;

		const run = (
			name: string,
			fixtures: ReadonlyArray<(typeof moduleFixtures)[number]>,
		) =>
			withTempDir(name, async (directory) => {
				for (const fixture of fixtures)
					await writeJson(join(directory, fixture.root, "forge.json"), {
						id: fixture.id,
						type: "app",
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: { integration: "src/integration.ts" },
					});

				const plan = await Effect.runPromise(
					planInstalledEffect(
						directory,
						{},
						[
							{
								definitionId: "parent",
								targets: [{ kind: "project" }],
							},
						],
						registry,
					),
				);

				const integrationInstall = plan.manifest.installs.find(
					(install) => install.definitionId === "integration",
				);

				const targetRoots =
					integrationInstall?.targets.flatMap((target) =>
						target.kind === "module"
							? [plan.manifest.modules[target.moduleId]?.root ?? ""]
							: [],
					) ?? [];

				const adapterWrites = plan.writes
					.filter((write) => write.path.endsWith("/adapter.txt"))
					.map((write) => ({ content: write.content, path: write.path }));

				return { adapterWrites, targetRoots };
			});

		const ordered = await run("planner-adapter-order", moduleFixtures);
		const shuffled = await run("planner-adapter-order-shuffled", [
			moduleFixtures[1],
			moduleFixtures[0],
		]);

		expect(ordered).toEqual(shuffled);
		expect(ordered.targetRoots).toEqual(["apps/alpha", "apps/zeta"]);
		expect(ordered.adapterWrites).toEqual([
			{ content: "apps/alpha\n", path: "apps/alpha/adapter.txt" },
			{ content: "apps/zeta\n", path: "apps/zeta/adapter.txt" },
		]);
	});

	it("reports a missing adapter with a natural sentence", async () => {
		await withTempDir("planner-adapter-missing", async (directory) => {
			const nextjs = defineFramework({
				id: "nextjs",
				configFile: "next.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Next.js",
				sourceRoot: "",
				slots: ["trpc"],
				tsconfigPreset: { content: {}, name: "nextjs" },
			});

			const tanstack = defineFramework({
				id: "tanstack-start",
				configFile: "vite.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "TanStack Start",
				sourceRoot: "",
				slots: ["trpc"],
				tsconfigPreset: { content: {}, name: "tanstack-start" },
			});

			const template = defineTemplate<TestConfig>({
				id: "tanstack-start/base",
				framework: "tanstack-start",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "tanstack-start",
				contribute: () => [
					ensureAppModule("web", "apps/web", {
						framework: "tanstack-start",
						template: { id: "tanstack-start/base", version: 1 },
						slots: { trpc: "src/routes/api/trpc/$.ts" },
					}),
				],
			});

			const addon = defineAddon<TestConfig>({
				id: "trpc",
				name: "tRPC",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "single",
				when: () => true,
				contribute: () => [],
			});

			const nextjsAdapter = defineAdapter<TestConfig>({
				addon: "trpc",
				framework: "nextjs",
				requiredSlots: ["trpc"],
				contribute: () => [],
			});

			const registry = defineRegistry({
				adapters: [nextjsAdapter],
				frameworks: [nextjs, tanstack],
				templates: [template],
				addons: [addon],
			});

			const exit = await Effect.runPromiseExit(
				planCreateEffect(
					directory,
					{ rpc: "trpc", web: "tanstack-start" },
					registry,
				),
			);

			expect(plannerFailure(exit)?.message).toBe(
				"tRPC does not support TanStack Start yet.",
			);
		});
	});

	it("rejects a project install target for an adapter addon", async () => {
		await withTempDir("planner-adapter-project-target", async (directory) => {
			const exit = await Effect.runPromiseExit(
				planInstalledEffect(
					directory,
					{},
					[
						{
							definitionId: "integration",
							targets: [{ kind: "project" }],
						},
					],
					adapterGuardRegistry,
				),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"The whole project can't take integration, which only targets an app.",
			);
		});
	});

	it("skips a deleted module install target for an adapter addon", async () => {
		await withTempDir("planner-adapter-app-missing", async (directory) => {
			const plan = await Effect.runPromise(
				planInstalledEffect(
					directory,
					{},
					[
						{
							definitionId: "integration",
							targets: [{ kind: "module", moduleId: "abcde" }],
						},
					],
					adapterGuardRegistry,
				),
			);

			expect(plan.manifest.installs).toEqual([
				{
					definitionId: "integration",
					targets: [{ kind: "module", moduleId: "abcde" }],
				},
			]);

			expect(plan.writes).toEqual([]);
		});
	});

	it("rejects an installed adapter target with an unregistered framework", async () => {
		await withTempDir(
			"planner-adapter-framework-missing",
			async (directory) => {
				const exit = await Effect.runPromiseExit(
					planInstalledWithDiscoveryEffect(
						directory,
						{},
						[
							{
								definitionId: "integration",
								targets: [{ kind: "module", moduleId: "abcde" }],
							},
						],
						adapterGuardRegistry,
						[
							{
								id: "abcde",
								type: "app",
								framework: "nextjs",
								root: "apps/nextjs",
								template: { id: "base", version: 1 },
								slots: { integration: "src/integration.ts" },
							},
							{
								id: "abcde",
								type: "app",
								framework: "missing",
								root: "apps/missing",
								template: { id: "base", version: 1 },
								slots: { integration: "src/integration.ts" },
							},
						],
					),
				);

				const error = plannerFailure(exit);

				expect(error?.message).toBe(
					"apps/missing uses missing, which no installed framework defines, so integration can't adapt to it.",
				);

				expect(error?.path).toBe("apps/missing");
			},
		);
	});

	it("reports an unsupported installed adapter framework naturally", async () => {
		await withTempDir(
			"planner-installed-adapter-missing",
			async (directory) => {
				const exit = await Effect.runPromiseExit(
					planInstalledWithDiscoveryEffect(
						directory,
						{},
						[
							{
								definitionId: "integration",
								targets: [{ kind: "module", moduleId: "abcde" }],
							},
						],
						adapterGuardUnsupportedRegistry,
						[
							{
								id: "abcde",
								type: "app",
								framework: "nextjs",
								root: "apps/nextjs",
								template: { id: "base", version: 1 },
								slots: { integration: "src/integration.ts" },
							},
							{
								id: "abcde",
								type: "app",
								framework: "astro",
								root: "apps/astro",
								template: { id: "base", version: 1 },
								slots: { integration: "src/integration.ts" },
							},
						],
					),
				);

				expect(plannerFailure(exit)?.message).toBe(
					"Integration does not support Astro yet.",
				);
			},
		);
	});

	it("collects an adapter leaf file from a resolved module slot path", async () => {
		await withTempDir(
			"planner-adapter-resolved-slot-path",
			async (directory) => {
				await writeJson(join(directory, "apps/web/forge.json"), {
					id: "abcde",
					type: "app",
					framework: "nextjs",
					template: { id: "nextjs/base", version: 1 },
					slots: { integration: "src/integration.ts" },
				});

				const adapter = defineAdapter<TestConfig>({
					addon: "integration",
					framework: "nextjs",
					requiredSlots: ["integration"],
					contribute: (context) => {
						const target = moduleTarget(context.module);
						return [
							leafTextFile(
								target,
								slotPath(target, "integration"),
								"integrated\n",
							),
						];
					},
				});

				const registry = defineRegistry({
					adapters: [adapter],
					frameworks: [adapterGuardNextjs],
					templates: [],
					addons: [adapterGuardAddon],
				});

				const plan = await Effect.runPromise(
					planInstalledEffect(
						directory,
						{},
						[
							{
								definitionId: "integration",
								targets: [{ kind: "module", moduleId: "abcde" }],
							},
						],
						registry,
					),
				);

				expect(
					plan.writes.find(
						(write) => write.path === "apps/web/src/integration.ts",
					)?.content,
				).toBe("integrated\n");
			},
		);
	});

	it("validates adapter slots against the filled module map", async () => {
		await withTempDir("planner-adapter-slots", async (directory) => {
			const framework = defineFramework({
				id: "nextjs",
				configFile: "next.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Next.js",
				sourceRoot: "",
				slots: ["trpc"],
				tsconfigPreset: { content: {}, name: "nextjs" },
			});

			const template = defineTemplate<TestConfig>({
				id: "nextjs/base",
				framework: "nextjs",
				name: "Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "nextjs",
				contribute: () => [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: {},
					}),
				],
			});

			const addon = defineAddon<TestConfig>({
				id: "trpc",
				name: "tRPC",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "single",
				when: () => true,
				contribute: () => [],
			});

			const adapter = defineAdapter<TestConfig>({
				addon: "trpc",
				framework: "nextjs",
				requiredSlots: ["trpc"],
				contribute: () => [],
			});

			const registry = defineRegistry({
				adapters: [adapter],
				frameworks: [framework],
				templates: [template],
				addons: [addon],
			});

			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, { rpc: "trpc", web: "nextjs" }, registry),
			);

			expect(plannerFailure(exit)?.message).toBe(
				"tRPC requires the trpc slot, but apps/web does not provide it.",
			);
		});
	});

	it("rejects an addon when the selected framework lacks its required slot", async () => {
		await withTempDir("planner-required-slot", async (directory) => {
			const fakeFramework = defineFramework({
				id: "fake",
				configFile: "fake.config.ts",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Fake Framework",
				sourceRoot: "",
				slots: ["layout"],
				tsconfigPreset: { content: {}, name: "fake" },
			});

			const fakeTemplate = defineTemplate<TestConfig>({
				id: "fake/base",
				framework: "fake",
				name: "Fake Base",
				version: 1,
				category: "web",
				when: (config) => config.web === "nextjs",
				contribute: () => [
					ensureAppModule("web", "apps/web", {
						framework: "fake",
						template: { id: "base", version: 1 },
						slots: { layout: "app/layout.tsx" },
					}),
				],
			});

			const trpc = defineAddon<TestConfig>({
				id: "trpc",
				name: "tRPC",
				version: "0.1.0",
				category: "addon",
				exclusive: false,
				targetMode: "single",
				compatibility: {
					app: {
						frameworks: ["fake"],
						requiredSlots: ["trpc"],
					},
				},
				when: (config) => config.rpc === "trpc",
				contribute: () => [],
			});

			const registry = defineRegistry({
				frameworks: [fakeFramework],
				templates: [fakeTemplate],
				addons: [trpc],
			});

			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, { rpc: "trpc", web: "nextjs" }, registry),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"tRPC requires the trpc slot, but Fake Framework does not provide it.",
			);
		});
	});

	it("fails when a surface and leaf file claim the same path", async () => {
		await withTempDir("planner-write-collision", async (directory) => {
			const collision = defineAddon<TestConfig>({
				id: "collision",
				name: "Collision",
				version: "0.1.0",
				category: "tooling",
				exclusive: false,
				targetMode: "single",
				compatibility: {
					app: {
						frameworks: ["nextjs"],
						requiredSlots: ["layout"],
					},
				},
				when: (config) => config.collision === true,
				contribute: () => [
					leafTextFile(
						ensuredModuleTarget("web"),
						"app/layout.tsx",
						"collision",
					),
				],
			});

			const exit = await Effect.runPromiseExit(
				planCreateEffect(
					directory,
					{ collision: true, web: "nextjs" },
					testRegistry([collision]),
				),
			);

			const error = plannerFailure(exit);

			expect(error?.path).toBe("apps/web/app/layout.tsx");
			expect(error?.message).toBe(
				"apps/web/app/layout.tsx is written by both nextjs/base and collision as two different files.",
			);
		});
	});

	it.each(["forge.json", "./forge.json", "forge.json/", "FORGE.JSON"])(
		"fails when a leaf file %s claims a module marker",
		async (leafPath) => {
			await withTempDir("planner-marker-collision", async (directory) => {
				const marker = defineAddon<TestConfig>({
					id: "marker",
					name: "Marker",
					version: "0.1.0",
					category: "tooling",
					exclusive: false,
					targetMode: "single",
					compatibility: {
						app: {
							frameworks: ["nextjs"],
							requiredSlots: ["layout"],
						},
					},
					when: (config) => config.collision === true,
					contribute: () => [
						leafTextFile(ensuredModuleTarget("web"), leafPath, "invalid"),
					],
				});

				const exit = await Effect.runPromiseExit(
					planCreateEffect(
						directory,
						{ collision: true, web: "nextjs" },
						testRegistry([marker]),
					),
				);

				expect(
					posix.resolve("/", plannerFailure(exit)?.path ?? "").toLowerCase(),
				).toBe("/apps/web/forge.json");
			});
		},
	);

	it("keeps every write in a non-colliding multi-module plan", async () => {
		await withTempDir("planner-non-colliding-writes", async (directory) => {
			const plan = await Effect.runPromise(
				planCreateEffect(
					directory,
					{ ui: true, web: "nextjs" },
					testRegistry(),
				),
			);

			expect(plan.writes.map((write) => write.path).sort()).toEqual([
				"apps/web/app/layout.tsx",
				"apps/web/forge.json",
				"packages/ui/forge.json",
				"packages/ui/src/lib/utils.ts",
			]);
		});
	});

	it("fails when a template module target matches no modules", async () => {
		await withTempDir("planner-template-target-missing", async (directory) => {
			const decor = defineAddon<TestConfig>({
				id: "decor",
				name: "Decor",
				version: "0.1.0",
				category: "ui",
				exclusive: false,
				targetMode: "single",
				when: () => true,
				contribute: () => [
					surfaceText(templateModuleTarget("missing", 1), "layout", "decor"),
				],
			});

			const registry = defineRegistry({
				frameworks: [],
				templates: [],
				addons: [decor],
			});

			const exit = await Effect.runPromiseExit(
				planCreateEffect(directory, {}, registry),
			);

			const error = plannerFailure(exit);

			expect(error?.message).toBe(
				"This project has no missing module for decor to write to.",
			);
		});
	});

	it("formats workspace dependencies for the configured package manager", async () => {
		await withTempDir("planner-npm-dependencies", async (directory) => {
			const kit = defineAddon<TestConfig>({
				id: "kit",
				name: "Kit",
				version: "0.1.0",
				category: "tooling",
				exclusive: false,
				targetMode: "single",
				when: (config) => config.kit === true,
				contribute: () => [
					ensurePackageModule("kit", "packages/kit", {
						packageType: "library",
						template: { id: "kit", version: 1 },
						capabilities: [],
						slots: {},
					}),
					surfaceDependencies(ensuredModuleTarget("kit"), "packageJson", [
						{ name: "@acme/ui", version: "workspace:*", type: "dependencies" },
					]),
				],
			});

			const registry = defineRegistry({
				frameworks: [],
				templates: [],
				addons: [kit],
			});

			const readDependency = (plan: ProjectPlan) => {
				const packageJson = plan.writes.find(
					(write) => write.path === "packages/kit/package.json",
				);

				expect(packageJson).toBeDefined();
				if (!packageJson) throw new Error("Missing Package Json Write");

				return decodePackageJson(packageJson.content).dependencies["@acme/ui"];
			};

			const npmPlan = await Effect.runPromise(
				planCreateEffect(
					directory,
					{ kit: true, packageManager: "npm" },
					registry,
				),
			);

			const pnpmPlan = await Effect.runPromise(
				planCreateEffect(
					directory,
					{ kit: true, packageManager: "pnpm" },
					registry,
				),
			);

			expect(readDependency(npmPlan)).toBe("*");
			expect(readDependency(pnpmPlan)).toBe("workspace:*");
		});
	});
});

describe("planner import order", () => {
	const unsorted = [
		'import { auth } from "@zeta/auth";',
		'import { getConnInfo } from "@hono/node-server/conninfo";',
		"",
	].join("\n");

	const sorted = [
		'import { getConnInfo } from "@hono/node-server/conninfo";',
		'import { auth } from "@zeta/auth";',
		"",
	].join("\n");

	function importOrderRegistry() {
		const routes = defineAddon<TestConfig>({
			id: "routes",
			name: "Routes",
			version: "0.1.0",
			category: "addon",
			exclusive: false,
			targetMode: "single",
			when: () => true,
			contribute: () => [
				leafTextFile(projectTarget(), "src/route.ts", unsorted),
				leafTextFile(projectTarget(), "notes.md", unsorted),
			],
		});

		const linter = defineAddon<TestConfig>({
			id: "linter",
			name: "Linter",
			version: "0.1.0",
			category: "linter",
			exclusive: true,
			importOrder: "scope",
			targetMode: "single",
			when: (config) => config.kit === true,
			contribute: () => [],
		});

		return defineRegistry({
			frameworks: [],
			templates: [],
			addons: [routes, linter],
		});
	}

	it.each([
		{ kit: true, route: sorted },
		{ kit: false, route: unsorted },
	])(
		"sorts generated scripts only under a linter's order (linter: $kit)",
		async ({ kit, route }) => {
			await withTempDir("import-order", async (directory) => {
				const plan = await Effect.runPromise(
					planCreateEffect(directory, { kit }, importOrderRegistry()),
				);

				const content = (path: string) =>
					plan.writes.find((write) => write.path === path)?.content;

				expect(content("src/route.ts")).toBe(route);
				expect(content("notes.md")).toBe(unsorted);
			});
		},
	);
});
