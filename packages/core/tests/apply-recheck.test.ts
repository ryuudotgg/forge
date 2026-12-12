import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
	Apply,
	type ApplyPlan,
	ApplyRefused,
	CliVersion,
	State,
} from "../src/index";
import type { LockfileArtifact } from "../src/state-format";
import { hashContent, withTempDir, writeText } from "./harness";

const cliVersion = Layer.succeed(CliVersion, { version: "test-cli-version" });
function applyLayer(fileSystemLayer: Layer.Layer<FileSystem.FileSystem>) {
	return Layer.mergeAll(
		Apply.Default.pipe(Layer.provide(cliVersion)),
		State.Default.pipe(Layer.provide(cliVersion)),
	).pipe(Layer.provide(fileSystemLayer));
}

const coreLayer = applyLayer(NodeServices.layer);

function editWhenStaged(path: string, content: string) {
	let edited = false;

	return applyLayer(
		Layer.effect(
			FileSystem.FileSystem,
			Effect.map(FileSystem.FileSystem, (fileSystem) => ({
				...fileSystem,
				writeFileString: (target, written, options) =>
					fileSystem.writeFileString(target, written, options).pipe(
						Effect.tap(() => {
							if (edited || !target.endsWith("/state/lock.json"))
								return Effect.void;

							edited = true;
							return fileSystem.writeFileString(path, content);
						}),
					),
			})),
		).pipe(Layer.provide(NodeServices.layer)),
	);
}

function managed(
	path: string,
	hash: string,
	base?: LockfileArtifact["base"],
): LockfileArtifact {
	return {
		...(base === undefined ? {} : { base }),
		definitionIds: ["fixture"],
		hash,
		kind: base === undefined ? "file" : "surface",
		path,
	};
}

function plan(
	artifactId: string,
	artifact: LockfileArtifact,
	content: string,
	extra: ApplyPlan["writes"] = [{ content: "new\n", path: "new.txt" }],
): ApplyPlan {
	return {
		lockfile: { artifacts: { [artifactId]: artifact } },
		manifest: { config: {}, installs: [], modules: {} },
		removals: [],
		writes: [{ artifactId, content, path: artifact.path }, ...extra],
	};
}

async function expectRefusedUnpublished(
	directory: string,
	path: string,
	run: Effect.Effect<unknown, unknown>,
	edit: string,
) {
	const lockBefore = await readFile(
		join(directory, ".forge/lock.json"),
		"utf-8",
	);

	const error = await Effect.runPromise(Effect.flip(run));
	if (!(error instanceof ApplyRefused)) throw error;

	expect(error.message).toBe(
		`Forge cannot safely update these files:\n${path} was modified after Forge last managed it.`,
	);

	expect(error.path).toBe(path);
	expect(error.preflight.refusals).toEqual([
		{
			path,
			reason: "managed-file-modified",
			operation: "write",
			resolvedBy: ["user", "forge"],
		},
	]);

	expect(await readFile(join(directory, path), "utf-8")).toBe(edit);
	expect(await readFile(join(directory, ".forge/lock.json"), "utf-8")).toBe(
		lockBefore,
	);

	await expect(readFile(join(directory, "new.txt"))).rejects.toThrow();
	await expect(
		readFile(join(directory, ".forge/state.json")),
	).rejects.toThrow();
}

describe("a file edited between preflight and publish", () => {
	it("refuses a clean overwrite", async () => {
		await withTempDir("apply-recheck-overwrite", async (directory) => {
			const path = "config.txt";
			const artifactId = `project:file:${path}`;
			const rendered = "rendered\n";
			await Effect.runPromise(
				Apply.applyPlan(
					directory,
					plan(
						artifactId,
						managed(path, await hashContent(rendered)),
						rendered,
						[],
					),
				).pipe(Effect.provide(coreLayer)),
			);

			const incoming = "incoming\n";
			const edit = "mid-run\n";
			await expectRefusedUnpublished(
				directory,
				path,
				Apply.applyPlan(
					directory,
					plan(
						artifactId,
						managed(path, await hashContent(incoming)),
						incoming,
					),
				).pipe(Effect.provide(editWhenStaged(join(directory, path), edit))),
				edit,
			);
		});
	});

	it("refuses a clean merge", async () => {
		await withTempDir("apply-recheck-merge", async (directory) => {
			const path = "surface.json";
			const artifactId = "project:surface:fixture";
			const base = '{"forge":"base","user":"base"}\n';
			const baseHash = await hashContent(base);
			await Effect.runPromise(
				Apply.applyPlan(
					directory,
					plan(
						artifactId,
						managed(path, baseHash, { hash: baseHash, mergeKind: "json" }),
						base,
						[],
					),
				).pipe(Effect.provide(coreLayer)),
			);

			await writeText(
				join(directory, path),
				'{"forge":"base","user":"local"}\n',
			);

			const incoming = '{"forge":"next","user":"base"}\n';
			const incomingHash = await hashContent(incoming);
			const edit = '{"forge":"base","user":"mid-run"}\n';
			await expectRefusedUnpublished(
				directory,
				path,
				Apply.applyPlan(
					directory,
					plan(
						artifactId,
						managed(path, incomingHash, {
							hash: incomingHash,
							mergeKind: "json",
						}),
						incoming,
					),
				).pipe(Effect.provide(editWhenStaged(join(directory, path), edit))),
				edit,
			);
		});
	});

	it("refuses to release a starter the user restores", async () => {
		await withTempDir("apply-recheck-release", async (directory) => {
			const path = "welcome.tsx";
			const artifactId = `project:file:${path}`;
			const starter = async (content: string): Promise<ApplyPlan> => ({
				lockfile: {
					artifacts: {
						[artifactId]: {
							...managed(path, await hashContent(content)),
							update: "starter",
						},
					},
				},
				manifest: { config: {}, installs: [], modules: {} },
				removals: [],
				writes: [{ artifactId, content, path, update: "starter" }],
			});

			await Effect.runPromise(
				Apply.applyPlan(directory, await starter("v1\n")).pipe(
					Effect.provide(coreLayer),
				),
			);

			await writeText(join(directory, path), "edited\n");
			await expectRefusedUnpublished(
				directory,
				path,
				Apply.applyPlan(directory, await starter("v2\n")).pipe(
					Effect.provide(editWhenStaged(join(directory, path), "v1\n")),
				),
				"v1\n",
			);
		});
	});
});
