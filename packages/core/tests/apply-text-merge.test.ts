import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
	Apply,
	type ApplyOptions,
	CliVersion,
	CoreLive,
	defineFramework,
	defineRegistry,
	defineTemplate,
	ensureAppModule,
	ensuredModuleTarget,
	leafTextFile,
	Planner,
	State,
	surfaceText,
} from "../src/index";
import type { ProjectPlan } from "../src/planner";
import {
	hashContent,
	readLockfile,
	seedLockfile,
	withTempDir,
	writeText,
} from "./harness";

type Flavor = "a" | "b";

type TextConfig = { readonly web: "nextjs"; readonly flavor?: Flavor };

const layer = CoreLive.pipe(
	Layer.provide(Layer.succeed(CliVersion, { version: "test-cli-version" })),
	Layer.provideMerge(NodeServices.layer),
);

const render = (flavor: Flavor) =>
	`const a = 1;\nconst flavor = "${flavor}";\nconst c = 3;\n`;

const registry = defineRegistry({
	addons: [],
	adapters: [],
	frameworks: [
		defineFramework({
			id: "nextjs",
			name: "Next.js",
			configFile: "next.config.ts",
			sourceRoot: "",
			slots: ["page", "layout"],
			buildOutputs: [],
			ignoreDirs: [],
			tsconfigPreset: { content: {}, name: "nextjs" },
		}),
	],
	templates: [
		defineTemplate<TextConfig>({
			id: "nextjs/base",
			name: "Next.js",
			framework: "nextjs",
			version: 1,
			category: "web",
			when: () => true,
			contribute: ({ config }) => {
				const flavor = config.flavor ?? "a";
				const target = ensuredModuleTarget("web");
				return [
					ensureAppModule("web", "apps/web", {
						framework: "nextjs",
						template: { id: "nextjs/base", version: 1 },
						slots: { page: "app/page.tsx", layout: "app/layout.tsx" },
					}),
					surfaceText(target, "page", render(flavor)),
					surfaceText(target, "layout", `layout ${flavor}\n`, {
						update: "starter",
					}),
					leafTextFile(target, "config.ts", render(flavor)),
					leafTextFile(target, "generated.ts", `generated ${flavor}\n`, {
						generated: true,
					}),
					leafTextFile(target, "once.ts", `once ${flavor}\n`, {
						update: "write-once",
					}),
				];
			},
		}),
	],
});

const configPath = "apps/web/config.ts";

function run<A, E>(effect: Effect.Effect<A, E, Planner | Apply | State>) {
	return Effect.runPromise(effect.pipe(Effect.provide(layer)));
}

function planCreate(root: string) {
	return run(
		Effect.flatMap(Planner, (planner) =>
			planner.planCreate(root, { web: "nextjs" }, registry, {}),
		),
	);
}

function planFlavor(root: string, flavor: Flavor) {
	return run(
		Effect.gen(function* () {
			const planner = yield* Planner;
			const manifest = yield* State.readManifest(root);
			return yield* planner.planInstalled(
				root,
				{ web: "nextjs", flavor } satisfies TextConfig,
				manifest.installs,
				registry,
				{},
			);
		}),
	);
}

function apply(root: string, plan: ProjectPlan, options: ApplyOptions = {}) {
	return run(Apply.applyPlan(root, plan, { command: ["update"], ...options }));
}

function refusal(root: string, plan: ProjectPlan) {
	return run(Effect.flip(Apply.applyPlan(root, plan, { command: ["update"] })));
}

async function created(root: string) {
	await apply(root, await planCreate(root));
}

async function configArtifact(root: string) {
	const lockfile = await readLockfile(root);
	return Object.values(lockfile.artifacts).find(
		(artifact) => artifact.path === configPath,
	);
}

async function storedBase(root: string) {
	const hash = (await configArtifact(root))?.base?.hash;
	if (hash === undefined) throw new Error("Config Base Missing");
	return await readFile(join(root, ".forge/bases", hash), "utf-8");
}

async function readConfig(root: string) {
	return await readFile(join(root, configPath), "utf-8");
}

async function dropConfigBase(root: string) {
	const lockfile = await readLockfile(root);
	const artifacts = Object.fromEntries(
		Object.entries(lockfile.artifacts).map(([id, artifact]) => {
			if (artifact.path !== configPath) return [id, artifact];
			const { base: _base, ...rest } = artifact;
			return [id, rest];
		}),
	);

	await run(seedLockfile(root, { artifacts }));
}

const mine = "export const mine = 1;\n";

describe("text merge", () => {
	it("gives a line base to every text file except generated, write once and starter ones", async () => {
		await withTempDir("text-merge-eligibility", async (root) => {
			const plan = await planCreate(root);
			const kinds = Object.fromEntries(
				Object.values(plan.lockfile.artifacts).map((artifact) => [
					artifact.path,
					artifact.base?.mergeKind,
				]),
			);

			expect(kinds).toEqual({
				"apps/web/app/layout.tsx": undefined,
				"apps/web/app/page.tsx": "text",
				"apps/web/config.ts": "text",
				"apps/web/forge.json": undefined,
				"apps/web/generated.ts": undefined,
				"apps/web/once.ts": undefined,
			});
		});
	});

	it("skips a new starter group even when its custom entry merges cleanly", async () => {
		await withTempDir("text-merge-starter", async (root) => {
			const layout = "apps/web/app/layout.tsx";
			const dependent = (plan: ProjectPlan) => ({
				...plan,
				writes: plan.writes
					.map((write) =>
						write.path === layout
							? {
									...write,
									group: { key: "screen", entry: configPath, companion: false },
								}
							: write,
					)
					.reverse(),
			});

			const initial = dependent(await planCreate(root));
			await writeText(join(root, configPath), `${render("a")}${mine}`);
			await apply(root, initial, { resolutionPolicy: "user-files" });
			await expect(readFile(join(root, layout))).rejects.toThrow("ENOENT");

			const changed = dependent(await planFlavor(root, "b"));
			const merged = await apply(root, changed);
			expect(merged.mergedByLine).toEqual([configPath]);
			expect(await readConfig(root)).toBe(`${render("b")}${mine}`);
			await expect(readFile(join(root, layout))).rejects.toThrow("ENOENT");

			await writeText(join(root, configPath), render("b"));
			await apply(root, changed);
			expect(await readFile(join(root, layout), "utf-8")).toBe("layout b\n");
		});
	});

	it("records a declined text render once and merges later changes against it", async () => {
		await withTempDir("text-merge-unmanaged", async (root) => {
			const plan = await planCreate(root);
			await writeText(join(root, configPath), `${render("a")}${mine}`);

			const first = await apply(root, plan, { resolutionPolicy: "user-files" });
			expect(first.declined.map((change) => change.path)).toEqual([configPath]);
			expect(await storedBase(root)).toBe(render("a"));
			expect(await readConfig(root)).toBe(`${render("a")}${mine}`);

			const again = await apply(root, await planFlavor(root, "a"));
			expect(again.declined).toEqual([]);
			expect(again.written).toEqual([]);

			await apply(root, await planFlavor(root, "b"));
			expect(await readConfig(root)).toBe(`${render("b")}${mine}`);
		});
	});

	it("merges an edit on other lines and keeps Forge's render as the base", async () => {
		await withTempDir("text-merge-clean", async (root) => {
			await created(root);
			await writeText(join(root, configPath), `${render("a")}${mine}`);

			const result = await apply(root, await planFlavor(root, "b"));

			expect(await readConfig(root)).toBe(`${render("b")}${mine}`);
			expect(result.mergedByLine).toEqual([configPath]);
			expect(await storedBase(root)).toBe(render("b"));

			const again = await apply(root, await planFlavor(root, "a"));

			expect(await readConfig(root)).toBe(`${render("a")}${mine}`);
			expect(again.mergedByLine).toEqual([configPath]);
		});
	});

	const overlaps: ReadonlyArray<{
		readonly policy: "user" | "forge" | undefined;
		readonly expected: string;
	}> = [
		{ policy: undefined, expected: 'const flavor = "mine";' },
		{ policy: "user", expected: 'const flavor = "mine";' },
		{ policy: "forge", expected: render("b") },
	];

	it.each(overlaps)(
		"settles an edit on Forge's line with $policy",
		async ({ policy, expected }) => {
			await withTempDir("text-merge-overlap", async (root) => {
				await created(root);
				const edited = render("a").replace('"a"', '"mine"');
				await writeText(join(root, configPath), edited);
				const plan = await planFlavor(root, "b");
				if (policy === undefined) {
					expect(await refusal(root, plan)).toMatchObject({
						path: configPath,
						message: `Forge cannot safely update these files:\n${configPath} was modified after Forge last managed it.`,
					});

					expect(await readConfig(root)).toBe(edited);
					return;
				}

				const result = await apply(root, plan, { resolutionPolicy: policy });
				const content = await readConfig(root);

				expect(content).toContain(expected);
				expect(content).not.toContain("<<<<<<<");
				expect(result.mergedByLine).toEqual([]);
				expect(await storedBase(root)).toBe(render("b"));

				if (policy === "user")
					expect(result.declined.map((change) => change.path)).toEqual([
						configPath,
					]);
			});
		},
	);

	const flavors: ReadonlyArray<Flavor> = ["a", "b"];

	it.each(flavors)(
		"takes Forge's file under accept-forge for a mergeable edit, rendering %s",
		async (flavor) => {
			await withTempDir("text-merge-accept-forge", async (root) => {
				await created(root);
				await writeText(join(root, configPath), `${render("a")}${mine}`);

				const result = await apply(root, await planFlavor(root, flavor), {
					resolutionPolicy: "forge",
				});

				expect(await readConfig(root)).toBe(render(flavor));
				expect(result.mergedByLine).toEqual([]);
			});
		},
	);

	it("follows the hash rule once for a file with no stored base, then merges", async () => {
		await withTempDir("text-merge-legacy", async (root) => {
			await created(root);
			await dropConfigBase(root);

			await apply(root, await planFlavor(root, "b"));

			expect(await readConfig(root)).toBe(render("b"));
			expect(await storedBase(root)).toBe(render("b"));

			await dropConfigBase(root);
			await writeText(join(root, configPath), `${render("b")}${mine}`);

			expect(await refusal(root, await planFlavor(root, "a"))).toMatchObject({
				path: configPath,
				message: `Forge cannot safely update these files:\n${configPath} was modified after Forge last managed it.`,
			});

			await apply(root, await planFlavor(root, "a"), {
				resolutionPolicy: "user",
			});

			expect(await readConfig(root)).toBe(`${render("b")}${mine}`);
			expect(await storedBase(root)).toBe(render("a"));

			const merged = await apply(root, await planFlavor(root, "b"));

			expect(await readConfig(root)).toBe(`${render("b")}${mine}`);
			expect(merged.mergedByLine).toEqual([]);

			await apply(root, await planFlavor(root, "a"));

			expect(await readConfig(root)).toBe(`${render("a")}${mine}`);
			expect((await configArtifact(root))?.base?.hash).toBe(
				await hashContent(render("a")),
			);
		});
	});

	it("deletes a text file Forge no longer renders only once it holds no edit", async () => {
		await withTempDir("text-merge-removal", async (root) => {
			await created(root);
			await writeText(join(root, configPath), `${render("a")}${mine}`);
			await apply(root, await planFlavor(root, "b"));

			const withoutConfig = async () => {
				const plan = await planFlavor(root, "b");
				return {
					...plan,
					writes: plan.writes.filter((write) => write.path !== configPath),
					removals: [...plan.removals, configPath],
					lockfile: {
						artifacts: Object.fromEntries(
							Object.entries(plan.lockfile.artifacts).filter(
								([, artifact]) => artifact.path !== configPath,
							),
						),
					},
				};
			};

			expect(await refusal(root, await withoutConfig())).toMatchObject({
				path: configPath,
				message: `Forge cannot safely update these files:\n${configPath} was modified after Forge last managed it.`,
			});

			expect(await readConfig(root)).toBe(`${render("b")}${mine}`);

			await writeText(join(root, configPath), render("b"));
			await apply(root, await withoutConfig());

			await expect(readConfig(root)).rejects.toThrow("ENOENT");
		});
	});
});
