import { cpSync } from "node:fs";
import {
	appendFile,
	mkdir,
	readdir,
	readFile,
	stat,
	writeFile,
} from "node:fs/promises";
import { join, relative } from "node:path";
import { NodeServices } from "@effect/platform-node";
import {
	Cause,
	Deferred,
	Effect,
	Exit,
	Fiber,
	FileSystem,
	Layer,
	Option,
} from "effect";
import { describe, expect, it } from "vitest";
import {
	Apply,
	type ApplyPlan,
	CliVersion,
	CommandInterrupted,
	State,
} from "../src/index";
import type { LockfileArtifact } from "../src/state-format";
import { hashContent, readLockfile, withTempDir } from "./harness";

const nodeLayer = NodeServices.layer;
const cliVersion = Layer.succeed(CliVersion, { version: "test-cli-version" });
function applyLayer(fileSystem: Layer.Layer<FileSystem.FileSystem>) {
	return Layer.mergeAll(
		Apply.Default.pipe(Layer.provide(cliVersion)),
		State.Default.pipe(Layer.provide(cliVersion)),
	).pipe(Layer.provide(fileSystem));
}

const plainLayer = applyLayer(nodeLayer);

function watchedLayer(onStep: (target: string) => Effect.Effect<void>) {
	return applyLayer(
		Layer.effect(
			FileSystem.FileSystem,
			Effect.map(FileSystem.FileSystem, (fileSystem) => ({
				...fileSystem,
				rename: (from, to) =>
					fileSystem.rename(from, to).pipe(Effect.tap(() => onStep(to))),
				remove: (target, options) =>
					fileSystem
						.remove(target, options)
						.pipe(
							Effect.tap(() =>
								target.includes("/.forge/.staging-")
									? Effect.void
									: onStep(target),
							),
						),
			})),
		).pipe(Layer.provide(nodeLayer)),
	);
}

interface PlannedFile {
	readonly content: string;
	readonly mergeKind?: "json" | "lines";
	readonly update?: "write-once";
}

async function plan(
	files: Readonly<Record<string, PlannedFile>>,
	removals: ReadonlyArray<string> = [],
): Promise<ApplyPlan> {
	const artifacts: Record<string, LockfileArtifact> = {};
	const baseContents: Record<string, string> = {};
	const writes: Array<ApplyPlan["writes"][number]> = [];
	for (const [path, file] of Object.entries(files)) {
		const hash = await hashContent(file.content);
		const kind = file.mergeKind === undefined ? "file" : "surface";
		const artifactId = `project:${kind}:${path}`;
		artifacts[artifactId] =
			file.mergeKind === undefined
				? { definitionIds: ["fixture"], hash, kind, path }
				: {
						base: { hash, mergeKind: file.mergeKind },
						definitionIds: ["fixture"],
						hash,
						kind,
						path,
					};

		if (file.mergeKind !== undefined) baseContents[artifactId] = file.content;
		writes.push({
			artifactId,
			content: file.content,
			path,
			...(file.update === undefined ? {} : { update: file.update }),
		});
	}

	return {
		baseContents,
		lockfile: { artifacts },
		manifest: { config: {}, installs: [], modules: {} },
		removals: [...removals],
		writes,
	};
}

const created = {
	".gitignore": { content: "dist/\n", mergeKind: "lines" },
	"config.json": { content: '{\n\t"list": ["a", "b"]\n}\n', mergeKind: "json" },
	"keep.txt": { content: "keep\n" },
	"old.txt": { content: "old\n" },
} satisfies Record<string, PlannedFile>;

const added = {
	".gitignore": { content: "dist/\n.turbo/\n", mergeKind: "lines" },
	"config.json": {
		content: '{\n\t"list": ["a", "b", "forge"]\n}\n',
		mergeKind: "json",
	},
	"keep.txt": { content: "keep\n" },
	"nested/deep/new.txt": { content: "new\n" },
	"new.txt": { content: "new\n" },
	"routes.gen.ts": {
		content: "export const routes = [];\n",
		update: "write-once",
	},
} satisfies Record<string, PlannedFile>;

const later = {
	...added,
	"later.txt": { content: "later\n" },
} satisfies Record<string, PlannedFile>;

const createCommand = ["create"];
const addCommand = ["add", "vitest"];
const laterCommand = ["add", "lefthook"];

async function tree(root: string) {
	const entries: Record<string, string> = {};
	const walk = async (directory: string) => {
		for (const entry of await readdir(directory, { withFileTypes: true })) {
			const path = join(directory, entry.name);
			if (entry.isDirectory()) {
				entries[`${relative(root, path)}/`] = "";
				await walk(path);
			} else entries[relative(root, path)] = await readFile(path, "utf-8");
		}
	};

	await walk(root);
	return entries;
}

async function expectConsistent(root: string) {
	const lock = await readLockfile(root);
	for (const artifact of Object.values(lock.artifacts)) {
		const content = await readFile(join(root, artifact.path), "utf-8");
		expect(await hashContent(content), artifact.path).toBe(artifact.hash);

		if (artifact.base !== undefined)
			await stat(join(root, ".forge/bases", artifact.base.hash));
	}

	const forge = await readdir(join(root, ".forge"));
	expect(forge).not.toContain("state.json");
	expect(forge.filter((entry) => entry.startsWith(".staging-"))).toEqual([]);
}

function run(
	root: string,
	applyPlan: ApplyPlan,
	command: ReadonlyArray<string>,
	layer = plainLayer,
) {
	return Effect.runPromiseExit(
		Apply.applyPlan(root, applyPlan, { command }).pipe(Effect.provide(layer)),
	);
}

async function succeed(
	root: string,
	applyPlan: ApplyPlan,
	command: ReadonlyArray<string>,
) {
	const exit = await run(root, applyPlan, command);
	if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
}

async function scaffold(root: string) {
	await mkdir(root, { recursive: true });
	await succeed(root, await plan(created), createCommand);
	await appendFile(join(root, ".gitignore"), "secret/\n");
	await writeFile(join(root, "config.json"), '{\n\t"list": ["b"]\n}\n');
}

async function killAt(root: string, snapshot: string, step: number) {
	let steps = 0;
	const layer = watchedLayer(() =>
		Effect.suspend(() => {
			steps += 1;
			if (steps !== step) return Effect.void;

			cpSync(root, snapshot, { recursive: true });
			return Effect.die("killed");
		}),
	);

	await run(root, await plan(added, ["old.txt"]), addCommand, layer);
	return steps;
}

describe("interrupted commits", () => {
	it("resumes an interrupted init only for its original mapping", async () => {
		await withTempDir("init-retry", async (root) => {
			const command = ["init", "--config", "mapping.json"];
			const adoption = {
				name: "sample",
				modules: [{ id: "site", path: "clients/site", framework: "nextjs" }],
			} satisfies NonNullable<ApplyPlan["manifest"]["adoption"]>;

			const initial: ApplyPlan = {
				manifest: { config: {}, modules: {}, installs: [], adoption },
				lockfile: {
					artifacts: {},
					adoptionHash: await hashContent(JSON.stringify(adoption)),
				},
				writes: [],
				removals: [],
			};

			const interrupted = await run(
				root,
				initial,
				command,
				watchedLayer(() => Effect.die("killed")),
			);

			expect(Exit.isFailure(interrupted)).toBe(true);

			const before = await tree(root);
			expect(before[".forge/state.json"]).toBeDefined();
			const changed = await run(
				root,
				{
					...initial,
					manifest: {
						...initial.manifest,
						adoption: { ...adoption, name: "other" },
					},
				},
				command,
			);

			expect(
				Exit.isFailure(changed) && Cause.squash(changed.cause),
			).toBeInstanceOf(CommandInterrupted);

			expect(await tree(root)).toEqual(before);

			await succeed(root, initial, command);
			await expectConsistent(root);
			expect((await readLockfile(root)).adoptionHash).toBe(
				initial.lockfile.adoptionHash,
			);
		});
	});

	it("recovers from a kill after every step of the commit", async () => {
		await withTempDir("apply-kill", async (directory) => {
			const reference = join(directory, "reference");
			await scaffold(reference);
			await succeed(reference, await plan(added, ["old.txt"]), addCommand);
			const afterAdd = await tree(reference);

			await succeed(reference, await plan(later), laterCommand);
			const afterLater = await tree(reference);

			const counting = join(directory, "counting");
			await scaffold(counting);
			const total = await killAt(counting, join(directory, "unused"), 0);
			expect(total).toBeGreaterThan(5);

			const outcomes: Array<string> = [];
			for (let step = 1; step <= total; step++) {
				const root = join(directory, `run-${step}`);
				const snapshot = join(directory, `killed-${step}`);
				await scaffold(root);
				await killAt(root, snapshot, step);

				if ((await readdir(join(snapshot, ".forge"))).includes("state.json")) {
					const before = await tree(snapshot);
					const otherChoice = await plan(added, ["old.txt"]);
					const refusals: ReadonlyArray<
						readonly [ApplyPlan, ReadonlyArray<string>]
					> = [
						[await plan(later), laterCommand],
						[
							{
								...otherChoice,
								manifest: { ...otherChoice.manifest, config: { other: true } },
							},
							addCommand,
						],
					];

					for (const [refusedPlan, command] of refusals) {
						const refused = await run(snapshot, refusedPlan, command);
						const error = Exit.isFailure(refused)
							? Cause.findErrorOption(refused.cause)
							: Option.none();

						expect(
							Option.isSome(error) && error.value instanceof CommandInterrupted,
							`step ${step}`,
						).toBe(true);

						expect(Option.getOrThrow(error).message).toContain(
							"Run forge add vitest again",
						);

						expect(await tree(snapshot), `step ${step}`).toEqual(before);
					}

					const killedAgain = await run(
						snapshot,
						await plan(added, ["old.txt"]),
						addCommand,
						watchedLayer(() => Effect.die("killed again")),
					);

					expect(Exit.isFailure(killedAgain), `step ${step}`).toBe(true);

					await succeed(snapshot, await plan(added, ["old.txt"]), addCommand);
					await expectConsistent(snapshot);
					expect(await tree(snapshot), `step ${step}`).toEqual(afterAdd);
					outcomes.push("rerun");
				} else outcomes.push("published");

				await succeed(snapshot, await plan(later), laterCommand);
				await expectConsistent(snapshot);
				expect(await tree(snapshot), `step ${step}`).toEqual(afterLater);
			}

			expect(outcomes.join(" ")).toMatch(/^(rerun )+published( published)*$/);
		});
	}, 60_000);

	it("refuses to finish with a staged file that changed after the kill", async () => {
		await withTempDir("apply-tampered", async (directory) => {
			const root = join(directory, "project");
			const snapshot = join(directory, "killed");
			await scaffold(root);
			await killAt(root, snapshot, 1);

			const stagingEntries = (await readdir(join(snapshot, ".forge"))).filter(
				(entry) => entry.startsWith(".staging-"),
			);

			const staged = join(
				snapshot,
				".forge",
				stagingEntries[0] ?? "",
				"files/new.txt",
			);

			await writeFile(staged, "tampered\n");
			const exit = await run(
				snapshot,
				await plan(added, ["old.txt"]),
				addCommand,
			);

			const error = Exit.isFailure(exit)
				? Cause.findErrorOption(exit.cause)
				: Option.none();

			expect(Option.getOrThrow(error).message).toContain(
				"files/new.txt changed",
			);

			expect(await readdir(join(snapshot, ".forge"))).toContain("state.json");
		});
	});

	it("finishes the publish when interrupted mid commit", async () => {
		await withTempDir("apply-interrupt", async (directory) => {
			const reference = join(directory, "reference");
			await scaffold(reference);
			await succeed(reference, await plan(added, ["old.txt"]), addCommand);
			await succeed(reference, await plan(later), laterCommand);

			const root = join(directory, "project");
			await scaffold(root);
			const addPlan = await plan(added, ["old.txt"]);

			const exit = await Effect.runPromiseExit(
				Effect.gen(function* () {
					const reached = yield* Deferred.make<void>();
					let steps = 0;
					const layer = watchedLayer(() =>
						Effect.suspend(() => {
							steps += 1;
							return steps === 2
								? Deferred.succeed(reached, undefined)
								: Effect.void;
						}),
					);

					const fiber = yield* Apply.applyPlan(root, addPlan, {
						command: addCommand,
					}).pipe(Effect.provide(layer), Effect.forkChild);

					yield* Deferred.await(reached);
					yield* Fiber.interrupt(fiber);
					return yield* Fiber.await(fiber);
				}),
			);

			expect(Exit.isSuccess(exit) && Exit.hasInterrupts(exit.value)).toBe(true);
			await expectConsistent(root);
			await succeed(root, await plan(later), laterCommand);
			expect(await tree(root)).toEqual(await tree(reference));
		});
	});
});
