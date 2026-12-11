import { NodeServices } from "@effect/platform-node";
import { Cause, Effect, Exit, Layer, Option } from "effect";
import { describe, expect, it, vi } from "vitest";
import { ForgeError } from "../src/errors";
import {
	type AdapterModule,
	type AddonDefinition,
	CliVersion,
	CoreLive,
	type DefinitionRegistry,
	defineAddon,
	defineFramework,
	defineRegistry,
	defineTemplate,
	ensureAppModule,
	ensuredModuleTarget,
	leafTextFile,
	moduleTarget,
	Planner,
	projectTarget,
	slotPath,
} from "../src/index";
import { withTempDir } from "./harness";

interface FailureConfig extends Record<string, unknown> {}

const plannerLayer = CoreLive.pipe(
	Layer.provide(Layer.succeed(CliVersion, { version: "test-cli-version" })),
	Layer.provideMerge(NodeServices.layer),
);

function addon(
	id: string,
	contribute: AddonDefinition<FailureConfig>["contribute"],
	dependencies: AddonDefinition<FailureConfig>["dependencies"] = [],
) {
	return defineAddon<FailureConfig>({
		id,
		name: id,
		version: "1.0.0",
		category: "tooling",
		dependencies,
		exclusive: false,
		targetMode: "multiple",
		when: () => true,
		contribute,
	});
}

function webRegistry(
	addons: ReadonlyArray<AddonDefinition<FailureConfig>>,
	slots: Readonly<Record<string, string>> = { layout: "app/layout.tsx" },
) {
	const framework = defineFramework({
		id: "nextjs",
		buildOutputs: [],
		configFile: "next.config.ts",
		ignoreDirs: [],
		name: "Next.js",
		sourceRoot: "",
		slots: ["layout"],
		tsconfigPreset: { content: {}, name: "nextjs" },
	});

	const template = defineTemplate<FailureConfig>({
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
				slots,
			}),
		],
	});

	return defineRegistry({
		addons,
		frameworks: [framework],
		templates: [template],
	});
}

function plan(directory: string, registry: DefinitionRegistry<FailureConfig>) {
	return Effect.flatMap(Planner, (planner) =>
		planner.planCreate(directory, {}, registry, {}),
	).pipe(Effect.provide(plannerLayer));
}

async function failure(
	directory: string,
	registry: DefinitionRegistry<FailureConfig>,
) {
	const exit = await Effect.runPromiseExit(plan(directory, registry));
	if (!Exit.isFailure(exit)) throw new Error("Expected Planner Failure");

	const found = Cause.findErrorOption(exit.cause);
	if (Option.isNone(found) || !(found.value instanceof ForgeError))
		throw new Error("Expected Planner Error");

	return found.value;
}

describe("planner defensive failures", () => {
	it("rejects multiple selected templates", async () => {
		await withTempDir("planner-multiple-templates", async (directory) => {
			const first = defineTemplate<FailureConfig>({
				id: "first/base",
				framework: "first",
				name: "First",
				version: 1,
				category: "web",
				when: () => true,
				contribute: () => [],
			});

			const second = defineTemplate<FailureConfig>({
				...first,
				id: "second/base",
				name: "Second",
			});

			const error = await failure(
				directory,
				defineRegistry({
					addons: [],
					frameworks: [],
					templates: [first, second],
				}),
			);

			expect(error.message).toBe(
				"Only one web template can build first, but first/base and second/base are all selected.",
			);
		});
	});

	it("selects different frameworks in one template category", async () => {
		await withTempDir("planner-mixed-templates", async (directory) => {
			const first = defineTemplate<FailureConfig>({
				id: "first/base",
				framework: "first",
				name: "First",
				version: 1,
				category: "web",
				when: () => true,
				contribute: vi.fn(() => []),
			});

			const second = defineTemplate<FailureConfig>({
				...first,
				id: "second/base",
				framework: "second",
				name: "Second",
				contribute: vi.fn(() => []),
			});

			await Effect.runPromise(
				plan(
					directory,
					defineRegistry({
						addons: [],
						frameworks: [],
						templates: [first, second],
					}),
				),
			);

			expect(first.contribute).toHaveBeenCalledOnce();
			expect(second.contribute).toHaveBeenCalledOnce();
		});
	});

	it("selects one template per category and preserves web addon validation", async () => {
		await withTempDir("planner-template-categories", async (directory) => {
			const webFramework = defineFramework({
				id: "web",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Web",
				sourceRoot: "",
				slots: ["entry"],
				tsconfigPreset: { content: {}, name: "web" },
			});

			const backendFramework = defineFramework({
				id: "backend",
				buildOutputs: [],
				ignoreDirs: [],
				name: "Backend",
				sourceRoot: "",
				slots: ["entry"],
				tsconfigPreset: { content: {}, name: "backend" },
			});

			const web = defineTemplate<FailureConfig>({
				id: "web/base",
				framework: "web",
				name: "Web",
				version: 1,
				category: "web",
				when: () => true,
				contribute: () => [
					ensureAppModule("web", "apps/web", {
						framework: "web",
						template: { id: "web/base", version: 1 },
						slots: {},
					}),
				],
			});

			const backend = defineTemplate<FailureConfig>({
				id: "backend/base",
				framework: "backend",
				name: "Backend",
				version: 1,
				category: "backend",
				when: () => true,
				contribute: () => [
					ensureAppModule("backend", "apps/backend", {
						framework: "backend",
						template: { id: "backend/base", version: 1 },
						slots: {},
					}),
				],
			});

			const webOnly = defineAddon<FailureConfig>({
				id: "web-only",
				name: "Web Only",
				version: "1.0.0",
				category: "ui",
				exclusive: false,
				targetMode: "single",
				compatibility: { app: { frameworks: ["web"] } },
				when: () => true,
				contribute: () => [],
			});

			const registryFor = (
				addons: ReadonlyArray<AddonDefinition<FailureConfig>>,
			) =>
				defineRegistry({
					addons,
					frameworks: [webFramework, backendFramework],
					templates: [web, backend],
				});

			const result = await Effect.runPromise(
				plan(directory, registryFor([webOnly])),
			);

			expect(Object.values(result.manifest.modules)).toHaveLength(2);

			const backendOnly = defineAddon<FailureConfig>({
				id: "backend-only",
				name: "Backend Only",
				version: "1.0.0",
				category: "backend",
				exclusive: false,
				targetMode: "single",
				compatibility: { app: { frameworks: ["backend"] } },
				when: () => true,
				contribute: () => [],
			});

			const backendResult = await Effect.runPromise(
				plan(directory, registryFor([backendOnly])),
			);

			expect(Object.values(backendResult.manifest.modules)).toHaveLength(2);

			const unsupported = defineAddon<FailureConfig>({
				id: "unsupported",
				name: "Unsupported",
				version: "1.0.0",
				category: "ui",
				exclusive: false,
				targetMode: "single",
				compatibility: { app: { frameworks: ["unsupported"] } },
				when: () => true,
				contribute: () => [],
			});

			const error = await Effect.runPromise(
				Effect.flip(plan(directory, registryFor([unsupported]))),
			);

			expect(error).toBeInstanceOf(ForgeError);

			if (!(error instanceof ForgeError))
				throw new Error("Expected ForgeError");

			expect(error.message).toBe("Unsupported does not support Web.");
		});
	});

	it("rejects missing and cyclic definition dependencies", async () => {
		await withTempDir("planner-definition-graph", async (directory) => {
			const missing = addon("missing-parent", () => [], [
				{ id: "absent", type: "addon" },
			]);

			expect(
				(
					await failure(
						directory,
						defineRegistry({
							addons: [missing],
							frameworks: [],
							templates: [],
						}),
					)
				).message,
			).toBe(
				"This version of Forge doesn't have absent, which missing-parent depends on.",
			);

			const first = addon("first", () => [], [{ id: "second", type: "addon" }]);
			const second = addon("second", () => [], [
				{ id: "first", type: "addon" },
			]);

			expect(
				(
					await failure(
						directory,
						defineRegistry({
							addons: [first, second],
							frameworks: [],
							templates: [],
						}),
					)
				).message,
			).toBe(
				"Forge can't order first and second, because they depend on each other in a cycle.",
			);
		});
	});

	it("rejects missing ensured modules", async () => {
		await withTempDir("planner-module-failures", async (directory) => {
			const missing = addon("missing", () => [
				leafTextFile(ensuredModuleTarget("absent"), "file.ts", "missing\n"),
			]);

			expect(
				(
					await failure(
						directory,
						defineRegistry({
							addons: [missing],
							frameworks: [],
							templates: [],
						}),
					)
				).message,
			).toBe(
				"No addon in this project declares the absent module that missing writes to.",
			);
		});
	});

	it("rejects every invalid slot-path target shape", async () => {
		await withTempDir("planner-slot-path-failures", async (directory) => {
			const ensured = ensuredModuleTarget("web");
			const projectSlot = addon("project-slot", () => [
				leafTextFile(projectTarget(), slotPath(ensured, "layout"), "project\n"),
			]);

			expect(
				(await failure(directory, webRegistry([projectSlot]))).message,
			).toBe(
				"The layout slot exists only inside a module, so project-slot can't write it to the whole project.",
			);

			const missingModule: AdapterModule = {
				config: {
					framework: "nextjs",
					id: "zzzzz",
					slots: { layout: "app/layout.tsx" },
					template: { id: "nextjs/base", version: 1 },
					type: "app",
				},
				id: "zzzzz",
				root: "apps/missing",
			};

			const resolved = moduleTarget(missingModule);
			const missingSlotModule = addon("missing-slot-module", () => [
				leafTextFile(resolved, slotPath(resolved, "layout"), "missing\n"),
			]);

			expect(
				(await failure(directory, webRegistry([missingSlotModule]))).message,
			).toBe(
				"apps/missing, which missing-slot-module targets for its layout slot, isn't in this project.",
			);

			const mismatch = addon("slot-mismatch", () => [
				leafTextFile(ensured, slotPath(resolved, "layout"), "mismatch\n"),
			]);

			expect((await failure(directory, webRegistry([mismatch]))).message).toBe(
				"apps/web is the target of slot-mismatch, which writes to the layout slot of apps/missing.",
			);

			const invalid = addon("slot-invalid", () => [
				leafTextFile(ensured, slotPath(ensured, "layout"), "invalid\n"),
			]);

			expect(
				(await failure(directory, webRegistry([invalid], {}))).message,
			).toBe("apps/web has no layout slot for slot-invalid to write to.");
		});
	});

	it("maps content hashing failures", async () => {
		await withTempDir("planner-content-hash-failure", async (directory) => {
			const cause = new Error("digest failed");
			vi.spyOn(globalThis.crypto.subtle, "digest").mockRejectedValueOnce(cause);
			const hashing = addon("hashing", () => [
				leafTextFile(projectTarget(), "file.ts", "content\n"),
			]);

			const error = await failure(
				directory,
				defineRegistry({
					addons: [hashing],
					frameworks: [],
					templates: [],
				}),
			);

			expect(error.message).toBe("Content Hash Failed");
			expect(error.cause).toBe(cause);
		});
	});
});
