import { join, sep } from "node:path";
import { Context, Effect, FileSystem, Layer, Result, Schema } from "effect";
import { CliVersion, compareCliVersions } from "./cli-version";
import { StateError } from "./errors";
import { formatJson } from "./format/json";
import { hashContentHex } from "./hash";
import { formatSchemaIssues } from "./json";
import { processRunning } from "./project-lock";
import {
	decodeLockfile,
	decodeManifest,
	decodeStateBundle,
	defaultLockfile,
	defaultManifest,
	encodeManifest,
	type Lockfile,
	type LockfileArtifact,
	LockfileSchema,
	type Manifest,
	ManifestCliVersionSchema,
	type ManifestSchema,
	recordedCliVersion,
	type StateBundle,
	StateBundleCliVersionSchema,
} from "./state-format";

const BASES_DIR = "bases";
const PROJECT_STATE_DIR = ".forge";

const MANIFEST_FILE = "manifest.json";
const LOCKFILE_FILE = "lock.json";
const STATE_BUNDLE_FILE = "state.json";

function manifestPath(projectRoot: string) {
	return join(projectRoot, PROJECT_STATE_DIR, MANIFEST_FILE);
}

function lockfilePath(projectRoot: string) {
	return join(projectRoot, PROJECT_STATE_DIR, LOCKFILE_FILE);
}

function stateBundlePath(projectRoot: string) {
	return join(projectRoot, PROJECT_STATE_DIR, STATE_BUNDLE_FILE);
}

function basesPath(projectRoot: string) {
	return join(projectRoot, PROJECT_STATE_DIR, BASES_DIR);
}

function basePath(projectRoot: string, hash: string) {
	return join(basesPath(projectRoot), hash);
}

function validBaseHash(hash: string): boolean {
	return /^[a-f0-9]{64}$/.test(hash);
}

export interface ArtifactIndex {
	readonly byId: Map<string, LockfileArtifact>;
	readonly byPath: Map<string, LockfileArtifact>;
}

export function buildArtifactIndex(lockfile: Lockfile): ArtifactIndex {
	const byId = new Map<string, LockfileArtifact>();
	const byPath = new Map<string, LockfileArtifact>();
	for (const [id, artifact] of Object.entries(lockfile.artifacts)) {
		byId.set(id, artifact);
		byPath.set(artifact.path, artifact);
	}

	return { byId, byPath };
}

function ownedElsewhere(entry: string) {
	const owner = Number(/^\.staging-(\d+)-/.exec(entry)?.[1]);
	return (
		Number.isInteger(owner) && owner !== process.pid && processRunning(owner)
	);
}

const makeState = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const cliVersion = yield* CliVersion;

	const hashBaseContent = Effect.fn("State.hashBaseContent")(function* (
		content: string,
		path: string,
	) {
		return yield* hashContentHex(
			content,
			(cause) =>
				new StateError({ filePath: path, reason: "base-hash-failed", cause }),
		);
	});

	const refuseOlderCli = Effect.fn("State.refuseOlderCli")(function* (
		projectRoot: string,
		manifest: Pick<Manifest, "cliVersion">,
	) {
		const projectCliVersion = manifest.cliVersion;
		if (projectCliVersion === undefined) return;

		const order = compareCliVersions(projectCliVersion, cliVersion.version);
		if (order === undefined || order <= 0) return;

		return yield* new StateError({
			filePath: manifestPath(projectRoot),
			reason: "cli-version-older",
			projectCliVersion,
			runningCliVersion: cliVersion.version,
		});
	});

	const newerCliFirst =
		(recorded: Effect.Effect<string | undefined>) =>
		<A>(decoded: Effect.Effect<A, StateError>) =>
			decoded.pipe(
				Effect.catchIf(
					(error) => error.reason === "schema-version-unknown",
					(error) =>
						recorded.pipe(
							Effect.flatMap((projectCliVersion) => {
								const order =
									projectCliVersion === undefined
										? undefined
										: compareCliVersions(projectCliVersion, cliVersion.version);

								return Effect.fail(
									order === undefined || order <= 0
										? error
										: new StateError({
												cause: error.cause,
												filePath: error.filePath,
												issues: error.issues,
												projectCliVersion,
												reason: "schema-version-unknown",
												runningCliVersion: cliVersion.version,
											}),
								);
							}),
						),
				),
			);

	const supportedManifest = Effect.fn("State.supportedManifest")(function* (
		projectRoot: string,
		filePath: string,
		stored: typeof ManifestSchema.Type,
	) {
		const { registries, ...manifest } = stored;
		if (registries === undefined || registries.length === 0) return manifest;

		yield* refuseOlderCli(projectRoot, manifest);

		return yield* new StateError({
			filePath,
			reason: "registries-unsupported",
			registries,
		});
	});

	const readStateBundle = Effect.fn("State.readStateBundle")(function* (
		projectRoot: string,
	) {
		const path = stateBundlePath(projectRoot);
		const exists = yield* fs.exists(path).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "state-bundle-read-failed",
						cause,
					}),
			),
		);

		if (!exists) return undefined;

		const raw = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "state-bundle-read-failed",
						cause,
					}),
			),
		);

		const bundle = yield* decodeStateBundle(raw, path).pipe(
			newerCliFirst(
				Effect.sync(() => recordedCliVersion(raw, StateBundleCliVersionSchema)),
			),
		);

		return {
			...bundle,
			manifest: yield* supportedManifest(projectRoot, path, bundle.manifest),
		} satisfies StateBundle;
	});

	const readManifest = Effect.fn("State.readManifest")(function* (
		projectRoot: string,
	) {
		const bundle = yield* readStateBundle(projectRoot);
		if (bundle !== undefined) return bundle.manifest;

		const path = manifestPath(projectRoot);
		const exists = yield* fs.exists(path).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "manifest-read-failed",
						cause,
					}),
			),
		);

		if (!exists)
			return yield* new StateError({
				filePath: path,
				reason: "manifest-missing",
			});

		const raw = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "manifest-read-failed",
						cause,
					}),
			),
		);

		const stored = yield* decodeManifest(raw, path).pipe(
			newerCliFirst(
				Effect.sync(() => recordedCliVersion(raw, ManifestCliVersionSchema)),
			),
		);

		return yield* supportedManifest(projectRoot, path, stored);
	});

	const readManifestOrDefault = Effect.fn("State.readManifestOrDefault")(
		function* (projectRoot: string) {
			const path = manifestPath(projectRoot);

			const bundle = yield* readStateBundle(projectRoot);
			if (bundle !== undefined) return bundle.manifest;

			const exists = yield* fs.exists(path).pipe(
				Effect.mapError(
					(cause) =>
						new StateError({
							filePath: path,
							reason: "manifest-read-failed",
							cause,
						}),
				),
			);

			if (!exists) return defaultManifest();

			return yield* readManifest(projectRoot);
		},
	);

	const writeManifest = Effect.fn("State.writeManifest")(function* (
		projectRoot: string,
		manifest: Manifest,
	) {
		const path = manifestPath(projectRoot);

		yield* fs
			.makeDirectory(join(projectRoot, PROJECT_STATE_DIR), {
				recursive: true,
			})
			.pipe(
				Effect.mapError(
					(cause) =>
						new StateError({
							filePath: path,
							reason: "manifest-directory-failed",
							cause,
						}),
				),
			);

		yield* fs
			.writeFileString(
				path,
				formatJson(
					encodeManifest({ ...manifest, cliVersion: cliVersion.version }),
					{ compact: false },
				),
			)
			.pipe(
				Effect.mapError(
					(cause) =>
						new StateError({
							filePath: path,
							reason: "manifest-write-failed",
							cause,
						}),
				),
			);
	});

	const readLockfile = Effect.fn("State.readLockfile")(function* (
		projectRoot: string,
	) {
		const bundle = yield* readStateBundle(projectRoot);
		if (bundle !== undefined) return bundle.lockfile;

		const path = lockfilePath(projectRoot);
		const exists = yield* fs.exists(path).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "lockfile-read-failed",
						cause,
					}),
			),
		);

		if (!exists) {
			const manifestExists = yield* fs.exists(manifestPath(projectRoot)).pipe(
				Effect.mapError(
					(cause) =>
						new StateError({
							filePath: manifestPath(projectRoot),
							reason: "manifest-read-failed",
							cause,
						}),
				),
			);

			if (manifestExists) {
				const manifest = yield* readManifest(projectRoot);
				yield* refuseOlderCli(projectRoot, manifest);

				return yield* new StateError({
					filePath: path,
					reason: "lockfile-missing",
				});
			}

			return defaultLockfile();
		}

		const raw = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "lockfile-read-failed",
						cause,
					}),
			),
		);

		return yield* decodeLockfile(raw, path).pipe(
			newerCliFirst(
				fs.readFileString(manifestPath(projectRoot)).pipe(
					Effect.map((manifest) =>
						recordedCliVersion(manifest, ManifestCliVersionSchema),
					),
					Effect.orElseSucceed(() => undefined),
				),
			),
		);
	});

	const writeLockfile = Effect.fn("State.writeLockfile")(function* (
		projectRoot: string,
		lockfile: Lockfile,
	) {
		const path = lockfilePath(projectRoot);
		const encoded = yield* Schema.encodeEffect(LockfileSchema)(lockfile).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "lockfile-invalid",
						issues: formatSchemaIssues(cause, lockfile),
						cause,
					}),
			),
		);

		yield* fs
			.makeDirectory(join(projectRoot, PROJECT_STATE_DIR), {
				recursive: true,
			})
			.pipe(
				Effect.mapError(
					(cause) =>
						new StateError({
							filePath: path,
							reason: "lockfile-directory-failed",
							cause,
						}),
				),
			);

		yield* fs
			.writeFileString(path, formatJson(encoded, { compact: false }))
			.pipe(
				Effect.mapError(
					(cause) =>
						new StateError({
							filePath: path,
							reason: "lockfile-write-failed",
							cause,
						}),
				),
			);
	});

	const readBase = Effect.fn("State.readBase")(function* (
		projectRoot: string,
		hash: string,
	) {
		const path = basePath(projectRoot, hash);
		if (!validBaseHash(hash))
			return yield* new StateError({
				filePath: path,
				reason: "base-hash-invalid",
			});

		const content = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "base-read-failed",
						cause,
					}),
			),
		);

		if ((yield* hashBaseContent(content, path)) !== hash)
			return yield* new StateError({
				filePath: path,
				reason: "base-hash-mismatch",
			});

		return content;
	});

	const writeBase = Effect.fn("State.writeBase")(function* (
		projectRoot: string,
		hash: string,
		content: string,
	) {
		const path = basePath(projectRoot, hash);
		if (!validBaseHash(hash))
			return yield* new StateError({
				filePath: path,
				reason: "base-hash-invalid",
			});

		if ((yield* hashBaseContent(content, path)) !== hash)
			return yield* new StateError({
				filePath: path,
				reason: "base-hash-mismatch",
			});

		yield* fs.makeDirectory(basesPath(projectRoot), { recursive: true }).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "base-directory-failed",
						cause,
					}),
			),
		);

		const exists = yield* fs.exists(path).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "base-read-failed",
						cause,
					}),
			),
		);

		if (exists) {
			yield* readBase(projectRoot, hash);
			return;
		}

		yield* fs.writeFileString(path, content).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: path,
						reason: "base-write-failed",
						cause,
					}),
			),
		);
	});

	const garbageCollectBases = Effect.fn("State.garbageCollectBases")(function* (
		projectRoot: string,
		lockfile: Lockfile,
	) {
		const directory = basesPath(projectRoot);
		const exists = yield* fs.exists(directory).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: directory,
						reason: "base-directory-read-failed",
						cause,
					}),
			),
		);

		if (!exists) return;

		const referenced = new Set(
			Object.values(lockfile.artifacts).flatMap((artifact) =>
				artifact.base === undefined ? [] : [artifact.base.hash],
			),
		);

		const entries = yield* fs.readDirectory(directory).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: directory,
						reason: "base-directory-read-failed",
						cause,
					}),
			),
		);

		for (const entry of entries) {
			if (referenced.has(entry)) continue;

			const path = basePath(projectRoot, entry);
			yield* fs.remove(path).pipe(
				Effect.mapError(
					(cause) =>
						new StateError({
							filePath: path,
							reason: "base-remove-failed",
							cause,
						}),
				),
			);
		}
	});

	const clearStaging = Effect.fn("State.clearStaging")(function* (
		projectRoot: string,
	) {
		const directory = join(projectRoot, PROJECT_STATE_DIR);
		const contained = yield* Effect.all([
			fs.realPath(projectRoot),
			fs.realPath(directory),
		]).pipe(
			Effect.map(([root, state]) => state.startsWith(`${root}${sep}`)),
			Effect.orElseSucceed(() => false),
		);

		if (!contained) return;

		const journal = yield* Effect.result(readStateBundle(projectRoot));
		if (Result.isFailure(journal)) return;

		const pending = journal.success?.publication?.staging;
		const entries = yield* fs
			.readDirectory(directory)
			.pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

		for (const entry of entries)
			if (
				entry.startsWith(".staging-") &&
				`${PROJECT_STATE_DIR}/${entry}` !== pending &&
				!ownedElsewhere(entry)
			)
				yield* fs
					.remove(join(directory, entry), { recursive: true, force: true })
					.pipe(
						Effect.mapError(
							(cause) =>
								new StateError({
									filePath: join(directory, entry),
									reason: "staging-remove-failed",
									cause,
								}),
						),
					);
	});

	const isManagedProject = Effect.fn("State.isManagedProject")(function* (
		projectRoot: string,
	) {
		const stateBundle = stateBundlePath(projectRoot);
		const stateBundleExists = yield* fs.exists(stateBundle).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: stateBundle,
						reason: "state-bundle-read-failed",
						cause,
					}),
			),
		);

		if (stateBundleExists) return true;

		const lockfile = lockfilePath(projectRoot);
		const lockfileExists = yield* fs.exists(lockfile).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: lockfile,
						reason: "lockfile-read-failed",
						cause,
					}),
			),
		);

		if (lockfileExists) return true;

		const manifest = manifestPath(projectRoot);
		return yield* fs.exists(manifest).pipe(
			Effect.mapError(
				(cause) =>
					new StateError({
						filePath: manifest,
						reason: "manifest-read-failed",
						cause,
					}),
			),
		);
	});

	return {
		clearStaging,
		garbageCollectBases,
		isManagedProject,
		readBase,
		readLockfile,
		readManifest,
		readManifestOrDefault,
		readStateBundle,
		refuseOlderCli,
		writeLockfile,
		writeManifest,
		writeBase,
	};
});

type StateService = Effect.Success<typeof makeState>;

export class State extends Context.Service<State, StateService>()("State") {
	static readonly Default = Layer.effect(State, makeState);
	static readonly clearStaging = (
		...args: Parameters<StateService["clearStaging"]>
	) => State.use((service) => service.clearStaging(...args));
	static readonly garbageCollectBases = (
		...args: Parameters<StateService["garbageCollectBases"]>
	) => State.use((service) => service.garbageCollectBases(...args));
	static readonly isManagedProject = (
		...args: Parameters<StateService["isManagedProject"]>
	) => State.use((service) => service.isManagedProject(...args));
	static readonly readBase = (...args: Parameters<StateService["readBase"]>) =>
		State.use((service) => service.readBase(...args));
	static readonly readLockfile = (
		...args: Parameters<StateService["readLockfile"]>
	) => State.use((service) => service.readLockfile(...args));
	static readonly readManifest = (
		...args: Parameters<StateService["readManifest"]>
	) => State.use((service) => service.readManifest(...args));
	static readonly readManifestOrDefault = (
		...args: Parameters<StateService["readManifestOrDefault"]>
	) => State.use((service) => service.readManifestOrDefault(...args));
	static readonly readStateBundle = (
		...args: Parameters<StateService["readStateBundle"]>
	) => State.use((service) => service.readStateBundle(...args));
	static readonly refuseOlderCli = (
		...args: Parameters<StateService["refuseOlderCli"]>
	) => State.use((service) => service.refuseOlderCli(...args));
	static readonly writeBase = (
		...args: Parameters<StateService["writeBase"]>
	) => State.use((service) => service.writeBase(...args));
	static readonly writeLockfile = (
		...args: Parameters<StateService["writeLockfile"]>
	) => State.use((service) => service.writeLockfile(...args));
	static readonly writeManifest = (
		...args: Parameters<StateService["writeManifest"]>
	) => State.use((service) => service.writeManifest(...args));
}
