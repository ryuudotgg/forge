import { cp, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	Apply,
	type ApplyPlan,
	CliVersion,
	CoreLive,
	LockfileSchema,
	State,
} from "../src/index";
import { encodeLockfile } from "../src/state-format";
import {
	hashContent,
	readJson,
	readLockfile,
	withTempDir,
	writeJson,
	writeText,
} from "./harness";

const coreLayer = CoreLive.pipe(
	Layer.provide(Layer.succeed(CliVersion, { version: "test-cli-version" })),
	Layer.provideMerge(NodeServices.layer),
);

const baselineState = join(import.meta.dirname, "fixtures/baseline-state");

interface StoredArtifact {
	readonly base?: Readonly<Record<string, unknown>>;
	readonly hash: string;
	readonly path?: string;
	readonly update?: string;
	readonly [key: string]: unknown;
}

interface StoredLock {
	readonly artifacts: Readonly<Record<string, StoredArtifact>>;
	readonly schemaVersion: number;
}

interface StoredManifest {
	readonly config: Readonly<Record<string, unknown>>;
	readonly installs: ReadonlyArray<unknown>;
	readonly modules: Readonly<Record<string, { readonly root?: string }>>;
	readonly schemaVersion: number;
}

async function snapshot(directory: string) {
	const entries = await readdir(directory, {
		recursive: true,
		withFileTypes: true,
	});

	return Object.fromEntries(
		await Promise.all(
			entries
				.filter((entry) => entry.isFile())
				.map(async (entry): Promise<[string, string]> => {
					const path = join(entry.parentPath, entry.name);
					return [path, await readFile(path, "utf-8")];
				}),
		),
	);
}

const noOpUpdate = (projectRoot: string) =>
	Effect.gen(function* () {
		const lockfile = yield* State.readLockfile(projectRoot);
		const manifest = yield* State.readManifest(projectRoot);
		const baseContents: Record<string, string> = {};
		for (const [id, artifact] of Object.entries(lockfile.artifacts))
			if (artifact.base !== undefined)
				baseContents[id] = yield* State.readBase(
					projectRoot,
					artifact.base.hash,
				);

		yield* Apply.applyPlan(projectRoot, {
			baseContents,
			lockfile,
			manifest,
			removals: [],
			writes: [],
		});
	}).pipe(Effect.provide(coreLayer));

describe("settled state format", () => {
	it("rejects an adoption hash combined with detached ownership in either format", () => {
		const stored = {
			schemaVersion: 5,
			artifacts: {
				"project:file:logo.txt": {
					detached: true,
					owner: "user",
					hash: "a".repeat(64),
					definitionIds: ["logo"],
				},
			},
		};

		const lock = Schema.decodeUnknownSync(LockfileSchema)(stored);
		const adoptionHash = "b".repeat(64);
		expect(() => encodeLockfile({ ...lock, adoptionHash })).toThrow(
			/detached/i,
		);

		for (const schemaVersion of [3, 5])
			expect(
				Schema.decodeUnknownOption(LockfileSchema)({
					...stored,
					schemaVersion,
					adoptionHash,
				})._tag,
			).toBe("None");
	});

	it("rewrites the baseline project's state into the settled shape on a no op update", async () => {
		await withTempDir("state-format-baseline", async (directory) => {
			const state = join(directory, ".forge");
			await cp(baselineState, state, { recursive: true });

			const legacyLock = await readJson<StoredLock>(join(state, "lock.json"));
			const legacyManifest = await readJson<StoredManifest>(
				join(state, "manifest.json"),
			);

			const legacyBases = (await readdir(join(state, "bases"))).sort();
			await Effect.runPromise(noOpUpdate(directory));

			const manifest = await readJson<StoredManifest>(
				join(state, "manifest.json"),
			);

			const lock = await readJson<StoredLock>(join(state, "lock.json"));

			expect(manifest.schemaVersion).toBe(2);

			for (const key of ["path", "installDeps", "gitInit"])
				expect(manifest.config).not.toHaveProperty(key);

			expect(manifest.config).toMatchObject({
				packageManager: "pnpm",
				runtime: "node",
			});

			expect(manifest.installs).toEqual(legacyManifest.installs);
			expect(manifest.modules).toEqual(legacyManifest.modules);

			expect(lock.schemaVersion).toBe(2);
			expect(Object.keys(lock.artifacts)).toHaveLength(
				Object.keys(legacyLock.artifacts).length,
			);

			expect(Object.keys(lock.artifacts)).toEqual(
				Object.keys(lock.artifacts).toSorted(),
			);

			for (const [id, artifact] of Object.entries(lock.artifacts)) {
				expect(artifact).not.toHaveProperty("kind");
				expect(artifact.base ?? {}).not.toHaveProperty("semanticsVersion");
				expect(artifact.base?.hash).not.toBe(artifact.hash);
				expect(artifact.path === undefined).toBe(id.includes(":file:"));
			}

			for (const [moduleId, { root }] of Object.entries(manifest.modules))
				expect(lock.artifacts).toHaveProperty([
					`module:${moduleId}:file:${root}/forge.json`,
				]);

			const starters = (artifacts: StoredLock["artifacts"]) =>
				Object.values(artifacts)
					.filter((artifact) => artifact.update === "starter")
					.map((artifact) => artifact.hash)
					.sort();

			expect(starters(lock.artifacts)).toEqual(starters(legacyLock.artifacts));
			expect((await readdir(join(state, "bases"))).sort()).toEqual(legacyBases);

			const settled = await snapshot(state);
			await Effect.runPromise(noOpUpdate(directory));
			expect(await snapshot(state)).toEqual(settled);
		});
	});

	it("keeps ownership marks, declined renders and adopted bases through the rewrite", async () => {
		await withTempDir("state-format-marks", async (directory) => {
			const declined = '{\n\t"name": "forge"\n}\n';
			const adopted = "export const mine = 1;\n";

			const declinedHash = await hashContent(declined);
			const adoptedHash = await hashContent(adopted);
			const userHash = await hashContent('{\n\t"name": "user"\n}\n');
			const starterHash = await hashContent("# Acme\n");
			const markerHash = await hashContent('{"id":"abcde"}');

			await writeText(join(directory, ".forge/bases", declinedHash), declined);
			await writeText(join(directory, ".forge/bases", adoptedHash), adopted);
			await writeJson(join(directory, ".forge/manifest.json"), {
				config: {},
				installs: [],
				modules: { abcde: { definitionIds: ["web"], root: "apps/web" } },
				schemaVersion: 1,
			});

			await writeJson(join(directory, ".forge/lock.json"), {
				artifacts: {
					"module:abcde:file:forge.json": {
						definitionIds: ["web"],
						hash: markerHash,
						kind: "file",
						path: "apps/web/forge.json",
					},
					"project:file:README.md": {
						definitionIds: ["readme"],
						hash: starterHash,
						kind: "file",
						owner: "user",
						path: "README.md",
						update: "starter",
					},
					"project:file:src/mine.ts": {
						base: {
							hash: adoptedHash,
							mergeKind: "opaque",
							origin: "adopted",
							semanticsVersion: 1,
						},
						definitionIds: ["root"],
						hash: adoptedHash,
						kind: "file",
						path: "src/mine.ts",
					},
					"project:surface:rootPackageJson": {
						base: {
							hash: declinedHash,
							mergeKind: "json",
							semanticsVersion: 1,
						},
						definitionIds: ["root"],
						hash: userHash,
						kind: "surface",
						path: "package.json",
					},
				},
				schemaVersion: 1,
			});

			await Effect.runPromise(noOpUpdate(directory));

			expect(await readLockfile(directory)).toEqual({
				artifacts: {
					"module:abcde:file:apps/web/forge.json": {
						definitionIds: ["web"],
						hash: markerHash,
						kind: "file",
						path: "apps/web/forge.json",
					},
					"project:file:README.md": {
						definitionIds: ["readme"],
						hash: starterHash,
						kind: "file",
						owner: "user",
						path: "README.md",
						update: "starter",
					},
					"project:file:src/mine.ts": {
						base: { hash: adoptedHash, mergeKind: "opaque", origin: "adopted" },
						definitionIds: ["root"],
						hash: adoptedHash,
						kind: "file",
						path: "src/mine.ts",
					},
					"project:surface:rootPackageJson": {
						base: { hash: declinedHash, mergeKind: "json" },
						definitionIds: ["root"],
						hash: userHash,
						kind: "surface",
						path: "package.json",
					},
				},
			});

			expect(
				(await readJson<StoredLock>(join(directory, ".forge/lock.json")))
					.artifacts["project:surface:rootPackageJson"]?.base,
			).toEqual({ hash: declinedHash, mergeKind: "json" });
		});
	});

	describe("a stored base written under older merge rules", () => {
		const base =
			'{\n\t"name": "acme",\n\t"scripts": {\n\t\t"dev": "vite"\n\t}\n}\n';

		const user =
			'{\n\t"name": "acme",\n\t"scripts": {\n\t\t"dev": "vite",\n\t\t"mine": "echo mine"\n\t}\n}\n';

		const forge =
			'{\n\t"name": "acme",\n\t"scripts": {\n\t\t"dev": "vite --host"\n\t}\n}\n';

		const surfaceId = "project:surface:rootPackageJson";
		const removedId = "project:surface:workspaceConfig";
		const removed = '{\n\t"tasks": {}\n}\n';

		const seed = async (directory: string, semanticsVersion: number) => {
			const baseHash = await hashContent(base);
			const removedHash = await hashContent(removed);

			await writeText(join(directory, "package.json"), user);
			await writeText(join(directory, "turbo.json"), removed);
			await writeText(join(directory, ".forge/bases", baseHash), base);
			await writeText(join(directory, ".forge/bases", removedHash), removed);
			await writeJson(join(directory, ".forge/manifest.json"), {
				config: {},
				installs: [],
				modules: {},
				schemaVersion: 1,
			});

			await writeJson(join(directory, ".forge/lock.json"), {
				artifacts: {
					[surfaceId]: {
						base: { hash: baseHash, mergeKind: "json", semanticsVersion },
						definitionIds: ["root"],
						hash: baseHash,
						kind: "surface",
						path: "package.json",
					},
					[removedId]: {
						base: { hash: removedHash, mergeKind: "json", semanticsVersion },
						definitionIds: ["turbo"],
						hash: removedHash,
						kind: "surface",
						path: "turbo.json",
					},
				},
				schemaVersion: 1,
			});
		};

		const plan = async (): Promise<ApplyPlan> => {
			const forgeHash = await hashContent(forge);
			return {
				lockfile: {
					artifacts: {
						[surfaceId]: {
							base: { hash: forgeHash, mergeKind: "json" },
							definitionIds: ["root"],
							hash: forgeHash,
							kind: "surface",
							path: "package.json",
						},
					},
				},
				manifest: { config: {}, installs: [], modules: {} },
				removals: ["turbo.json"],
				writes: [
					{ artifactId: surfaceId, content: forge, path: "package.json" },
				],
			};
		};

		const update = async (semanticsVersion: number) =>
			withTempDir("state-format-merge-rules", async (directory) => {
				await seed(directory, semanticsVersion);
				await Effect.runPromise(
					Apply.applyPlan(directory, await plan()).pipe(
						Effect.provide(coreLayer),
					),
				);

				return {
					lock: await readLockfile(directory),
					packageJson: await readFile(join(directory, "package.json"), "utf-8"),
					tree: (await readdir(directory)).sort(),
				};
			});

		it("merges an edited file three ways and removes an untouched one", async () => {
			const old = await update(0);
			const current = await update(1);

			expect(old.packageJson).toBe(
				'{\n\t"name": "acme",\n\t"scripts": {\n\t\t"dev": "vite --host",\n\t\t"mine": "echo mine"\n\t}\n}\n',
			);

			expect(old).toEqual(current);
			expect(old.tree).not.toContain("turbo.json");
			expect(Object.keys(old.lock.artifacts)).toEqual([surfaceId]);
		});
	});

	it("offers both flags when the merge kind changed under an edited file", async () => {
		const path = ".gitignore";
		const id = "project:surface:gitignore";
		const old = "# Build\nold/\n";
		const user = "# Build\nold/\nmine/\n";
		const incoming = "# Build\ndist/\n";

		const incomingHash = await hashContent(incoming);
		const nextPlan: ApplyPlan = {
			lockfile: {
				artifacts: {
					[id]: {
						base: { hash: incomingHash, mergeKind: "lines" },
						definitionIds: ["gitignore"],
						hash: incomingHash,
						kind: "surface",
						path,
					},
				},
			},
			manifest: { config: {}, installs: [], modules: {} },
			removals: [],
			writes: [{ artifactId: id, content: incoming, path }],
		};

		const applied = (policy?: "user" | "forge") =>
			withTempDir("state-format-merge-kind", async (directory) => {
				const oldHash = await hashContent(old);
				await writeText(join(directory, path), user);
				await writeText(join(directory, ".forge/bases", oldHash), old);
				await writeJson(join(directory, ".forge/lock.json"), {
					artifacts: {
						[id]: {
							base: { mergeKind: "json" },
							definitionIds: ["gitignore"],
							hash: oldHash,
							path,
						},
					},
					schemaVersion: 2,
				});

				const result = await Effect.runPromise(
					Effect.result(
						Apply.applyPlan(
							directory,
							nextPlan,
							policy === undefined ? {} : { resolutionPolicy: policy },
						).pipe(Effect.provide(coreLayer)),
					),
				);

				const lock = await readLockfile(directory);
				const declined = await readdir(join(directory, ".forge"));
				const rerun = await Effect.runPromise(
					Effect.result(
						Apply.applyPlan(directory, nextPlan).pipe(
							Effect.provide(coreLayer),
						),
					),
				);

				return {
					artifact: lock.artifacts[id],
					content: await readFile(join(directory, path), "utf-8"),
					declined,
					rerun,
					result,
				};
			});

		const refused = await applied();
		expect(refused.content).toBe(user);
		expect(refused.result).toMatchObject({
			failure: {
				preflight: {
					refusals: [{ path, resolvedBy: ["user", "forge"] }],
				},
			},
		});

		const kept = await applied("user");
		expect(kept.result._tag).toBe("Success");
		expect(kept.content).toBe(user);
		expect(kept.artifact).toMatchObject({
			base: { hash: incomingHash, mergeKind: "lines" },
			hash: await hashContent(user),
		});

		expect(kept.declined).toContain("declined");
		expect(kept.rerun._tag).toBe("Success");

		const accepted = await applied("forge");
		expect(accepted.result._tag).toBe("Success");
		expect(accepted.content).toBe(incoming);
	});

	it("keeps an untouched surface that becomes a write-once file", async () => {
		await withTempDir("state-format-write-once", async (directory) => {
			const path = "apps/web/tsconfig.json";
			const content = '{\n\t"extends": "base"\n}\n';
			const hash = await hashContent(content);

			await writeText(join(directory, path), content);
			await writeText(join(directory, ".forge/bases", hash), content);
			await writeJson(join(directory, ".forge/lock.json"), {
				artifacts: {
					"project:surface:tsconfig": {
						base: { mergeKind: "json" },
						definitionIds: ["typescript"],
						hash,
						path,
					},
				},
				schemaVersion: 2,
			});

			const fileId = `project:file:${path}`;
			await Effect.runPromise(
				Apply.applyPlan(directory, {
					lockfile: {
						artifacts: {
							[fileId]: {
								definitionIds: ["typescript"],
								hash: await hashContent("{}\n"),
								kind: "file",
								path,
							},
						},
					},
					manifest: { config: {}, installs: [], modules: {} },
					removals: [],
					writes: [
						{ artifactId: fileId, content: "{}\n", path, update: "write-once" },
					],
				}).pipe(Effect.provide(coreLayer)),
			);

			expect(await readFile(join(directory, path), "utf-8")).toBe(content);
			expect((await readLockfile(directory)).artifacts[fileId]).toEqual({
				base: { hash, mergeKind: "opaque" },
				definitionIds: ["typescript"],
				hash,
				kind: "file",
				path,
			});
		});
	});

	it("refuses a pre-release lock whose file path is empty", async () => {
		await withTempDir("state-format-empty-path", async (directory) => {
			await writeJson(join(directory, ".forge/lock.json"), {
				artifacts: {
					"project:file:x": {
						definitionIds: [],
						hash: "h",
						kind: "file",
						path: "",
					},
				},
				schemaVersion: 1,
			});

			const error = await Effect.runPromise(
				Effect.flip(
					State.readLockfile(directory).pipe(Effect.provide(coreLayer)),
				),
			);

			expect(error).toMatchObject({
				_tag: "ForgeError",
				message: expect.stringMatching(/^Invalid Lockfile\n/),
			});
		});
	});

	it("reads a pre-release write-once file that kept its surface base", async () => {
		await withTempDir("state-format-v1-write-once", async (directory) => {
			await writeJson(join(directory, ".forge/lock.json"), {
				artifacts: {
					"project:file:tsconfig.json": {
						base: {
							hash: "h",
							mergeKind: "json",
							origin: "adopted",
							semanticsVersion: 1,
						},
						definitionIds: ["typescript"],
						hash: "h",
						kind: "surface",
						path: "tsconfig.json",
					},
				},
				schemaVersion: 1,
			});

			const lockfile = await Effect.runPromise(
				State.readLockfile(directory).pipe(Effect.provide(coreLayer)),
			);

			expect(lockfile.artifacts["project:file:tsconfig.json"]).toEqual({
				base: { hash: "h", mergeKind: "opaque", origin: "adopted" },
				definitionIds: ["typescript"],
				hash: "h",
				kind: "file",
				path: "tsconfig.json",
			});
		});
	});

	it("refuses to apply a plan whose artifact id names another path", async () => {
		await withTempDir("state-format-apply-id-path", async (directory) => {
			const error = await Effect.runPromise(
				Effect.flip(
					Apply.applyPlan(directory, {
						lockfile: {
							artifacts: {
								"project:file:a": {
									definitionIds: [],
									hash: "h",
									kind: "file",
									path: "b",
								},
							},
						},
						manifest: { config: {}, installs: [], modules: {} },
						removals: [],
						writes: [],
					}).pipe(Effect.provide(coreLayer)),
				),
			);

			expect(error).toMatchObject({
				path: "b",
				message: `Artifact Id Mismatch: ${"b"}`,
			});
		});
	});

	it("offers both flags when an old opaque render cannot merge as YAML", async () => {
		const path = "pnpm-workspace.yaml";
		const id = `project:file:${path}`;
		const old = "- apps/*\n";
		const user = "packages:\n  - apps/*\n  - mine/*\n";
		const incoming = "packages:\n  - apps/*\n  - packages/*\n";

		const incomingHash = await hashContent(incoming);
		const applied = (policy?: "user" | "forge") =>
			withTempDir("state-format-yaml-base", async (directory) => {
				const oldHash = await hashContent(old);

				await writeText(join(directory, path), user);
				await writeText(join(directory, ".forge/bases", oldHash), old);
				await writeJson(join(directory, ".forge/lock.json"), {
					artifacts: {
						[id]: {
							base: { mergeKind: "opaque" },
							definitionIds: ["pnpm"],
							hash: oldHash,
						},
					},
					schemaVersion: 2,
				});

				const result = await Effect.runPromise(
					Effect.result(
						Apply.applyPlan(
							directory,
							{
								lockfile: {
									artifacts: {
										[id]: {
											base: { hash: incomingHash, mergeKind: "yaml" },
											definitionIds: ["pnpm"],
											hash: incomingHash,
											kind: "file",
											path,
										},
									},
								},
								manifest: { config: {}, installs: [], modules: {} },
								removals: [],
								writes: [{ artifactId: id, content: incoming, path }],
							},
							policy === undefined ? {} : { resolutionPolicy: policy },
						).pipe(Effect.provide(coreLayer)),
					),
				);

				return {
					content: await readFile(join(directory, path), "utf-8"),
					result,
				};
			});

		expect((await applied()).result).toMatchObject({
			failure: {
				preflight: {
					refusals: [{ path, resolvedBy: ["user", "forge"] }],
				},
			},
		});

		const kept = await applied("user");
		expect(kept.result._tag).toBe("Success");
		expect(kept.content).toBe(user);

		const accepted = await applied("forge");
		expect(accepted.result._tag).toBe("Success");
		expect(accepted.content).toBe(incoming);
	});

	it("names the newer CLI before an unknown schema version", async () => {
		await withTempDir("state-format-newer-cli", async (directory) => {
			await writeJson(join(directory, ".forge/manifest.json"), {
				cliVersion: "9.0.0",
				modules: {},
				schemaVersion: 99,
			});

			await writeJson(join(directory, ".forge/lock.json"), {
				artifacts: {},
				schemaVersion: 99,
			});

			const releasedLayer = CoreLive.pipe(
				Layer.provide(Layer.succeed(CliVersion, { version: "1.0.0" })),
				Layer.provideMerge(NodeServices.layer),
			);

			const errors = await Promise.all([
				Effect.runPromise(
					Effect.flip(
						State.readLockfile(directory).pipe(Effect.provide(releasedLayer)),
					),
				),
				Effect.runPromise(
					Effect.flip(
						State.readManifest(directory).pipe(Effect.provide(releasedLayer)),
					),
				),
			]);

			for (const error of errors)
				expect(error).toMatchObject({
					message: `This project was last changed by Forge 9.0.0, but you're running Forge 1.0.0. Run Forge 9.0.0 or newer, for example with "npx @ryuugg/forge@latest", then try again.`,
					newerCli: { projectCliVersion: "9.0.0", runningCliVersion: "1.0.0" },
				});
		});
	});
});
