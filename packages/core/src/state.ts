import { join, sep } from "node:path";
import { Context, Effect, FileSystem, Layer, Result } from "effect";
import { CliVersion, compareCliVersions } from "./cli-version";
import {
	BaseUnreadable,
	ForgeError,
	LockfileMissing,
	ManifestMissing,
	OlderCli,
	UnknownStateVersion,
	UnsupportedRegistries,
} from "./errors";
import { hashContentHex } from "./hash";
import { processRunning } from "./project-lock";
import {
	decodeLockfile,
	decodeManifest,
	decodeStateBundle,
	defaultLockfile,
	defaultManifest,
	type Lockfile,
	type LockfileArtifact,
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

export function manifestPath(projectRoot: string) {
	return join(projectRoot, PROJECT_STATE_DIR, MANIFEST_FILE);
}

export function lockfilePath(projectRoot: string) {
	return join(projectRoot, PROJECT_STATE_DIR, LOCKFILE_FILE);
}

export function stateBundlePath(projectRoot: string) {
	return join(projectRoot, PROJECT_STATE_DIR, STATE_BUNDLE_FILE);
}

function basesPath(projectRoot: string) {
	return join(projectRoot, PROJECT_STATE_DIR, BASES_DIR);
}

export function basePath(projectRoot: string, hash: string) {
	return join(basesPath(projectRoot), hash);
}

export function validBaseHash(hash: string): boolean {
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
				new ForgeError({ path: path, message: "Base Hash Failed", cause }),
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

		return yield* new OlderCli({
			filePath: manifestPath(projectRoot),
			projectCliVersion,
			runningCliVersion: cliVersion.version,
		});
	});

	const newerCliFirst =
		(recorded: Effect.Effect<string | undefined>) =>
		<A>(decoded: Effect.Effect<A, ForgeError | UnknownStateVersion>) =>
			decoded.pipe(
				Effect.catchTag("UnknownStateVersion", (error) =>
					recorded.pipe(
						Effect.flatMap((projectCliVersion) => {
							if (projectCliVersion === undefined) return Effect.fail(error);

							const order = compareCliVersions(
								projectCliVersion,
								cliVersion.version,
							);

							return Effect.fail(
								order === undefined || order <= 0
									? error
									: new UnknownStateVersion({
											cause: error.cause,
											filePath: error.filePath,
											newerCli: {
												projectCliVersion,
												runningCliVersion: cliVersion.version,
											},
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

		return yield* new UnsupportedRegistries({ filePath, registries });
	});

	const readStateBundle = Effect.fn("State.readStateBundle")(function* (
		projectRoot: string,
	) {
		const path = stateBundlePath(projectRoot);
		const exists = yield* fs.exists(path).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: path,
						message: "State Bundle Read Failed",
						cause,
					}),
			),
		);

		if (!exists) return undefined;

		const raw = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: path,
						message: "State Bundle Read Failed",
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

	const parseManifest = Effect.fn("State.parseManifest")(function* (
		projectRoot: string,
		raw: string,
	) {
		const path = manifestPath(projectRoot);
		const stored = yield* decodeManifest(raw, path).pipe(
			newerCliFirst(
				Effect.sync(() => recordedCliVersion(raw, ManifestCliVersionSchema)),
			),
		);

		return yield* supportedManifest(projectRoot, path, stored);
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
					new ForgeError({
						path: path,
						message: "Manifest Read Failed",
						cause,
					}),
			),
		);

		if (!exists) return yield* new ManifestMissing({ filePath: path });

		const raw = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: path,
						message: "Manifest Read Failed",
						cause,
					}),
			),
		);

		return yield* parseManifest(projectRoot, raw);
	});

	const readManifestOrDefault = Effect.fn("State.readManifestOrDefault")(
		function* (projectRoot: string) {
			const path = manifestPath(projectRoot);

			const bundle = yield* readStateBundle(projectRoot);
			if (bundle !== undefined) return bundle.manifest;

			const exists = yield* fs.exists(path).pipe(
				Effect.mapError(
					(cause) =>
						new ForgeError({
							path: path,
							message: "Manifest Read Failed",
							cause,
						}),
				),
			);

			if (!exists) return defaultManifest();

			return yield* readManifest(projectRoot);
		},
	);

	const readLockfile = Effect.fn("State.readLockfile")(function* (
		projectRoot: string,
	) {
		const bundle = yield* readStateBundle(projectRoot);
		if (bundle !== undefined) return bundle.lockfile;

		const path = lockfilePath(projectRoot);
		const exists = yield* fs.exists(path).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: path,
						message: "Lockfile Read Failed",
						cause,
					}),
			),
		);

		if (!exists) {
			const manifestExists = yield* fs.exists(manifestPath(projectRoot)).pipe(
				Effect.mapError(
					(cause) =>
						new ForgeError({
							path: manifestPath(projectRoot),
							message: "Manifest Read Failed",
							cause,
						}),
				),
			);

			if (manifestExists) {
				const manifest = yield* readManifest(projectRoot);
				yield* refuseOlderCli(projectRoot, manifest);
				return yield* new LockfileMissing({ filePath: path });
			}

			return defaultLockfile();
		}

		const raw = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: path,
						message: "Lockfile Read Failed",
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

	const readBase = Effect.fn("State.readBase")(function* (
		projectRoot: string,
		hash: string,
	) {
		const path = basePath(projectRoot, hash);
		if (!validBaseHash(hash))
			return yield* new ForgeError({
				path: path,
				message: "Invalid Base Hash",
			});

		const content = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new BaseUnreadable({
						filePath: path,
						message: "Base Read Failed",
						cause,
					}),
			),
		);

		if ((yield* hashBaseContent(content, path)) !== hash)
			return yield* new BaseUnreadable({
				filePath: path,
				message: "Base Hash Mismatch",
			});

		return content;
	});

	const garbageCollectBases = Effect.fn("State.garbageCollectBases")(function* (
		projectRoot: string,
		lockfile: Lockfile,
	) {
		const directory = basesPath(projectRoot);
		const exists = yield* fs.exists(directory).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: directory,
						message: "Base Directory Read Failed",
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
					new ForgeError({
						path: directory,
						message: "Base Directory Read Failed",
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
						new ForgeError({
							path: path,
							message: "Base Remove Failed",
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
								new ForgeError({
									path: join(directory, entry),
									message: "Staging Remove Failed",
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
					new ForgeError({
						path: stateBundle,
						message: "State Bundle Read Failed",
						cause,
					}),
			),
		);

		if (stateBundleExists) return true;

		const lockfile = lockfilePath(projectRoot);
		const lockfileExists = yield* fs.exists(lockfile).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: lockfile,
						message: "Lockfile Read Failed",
						cause,
					}),
			),
		);

		if (lockfileExists) return true;

		const manifest = manifestPath(projectRoot);
		return yield* fs.exists(manifest).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: manifest,
						message: "Manifest Read Failed",
						cause,
					}),
			),
		);
	});

	const decodeInspectionState = Effect.fn("State.decodeInspectionState")(
		function* (
			root: string,
			raw: { readonly manifest: string; readonly lockfile: string },
		) {
			const manifest = yield* parseManifest(root, raw.manifest);
			yield* refuseOlderCli(root, manifest);

			const lockfile = yield* decodeLockfile(raw.lockfile, lockfilePath(root));
			return { manifest, lockfile };
		},
	);

	return {
		clearStaging,
		decodeInspectionState,
		garbageCollectBases,
		isManagedProject,
		readBase,
		readLockfile,
		readManifest,
		readManifestOrDefault,
		readStateBundle,
		refuseOlderCli,
	};
});

type StateService = Effect.Success<typeof makeState>;

export class State extends Context.Service<State, StateService>()("State") {
	static readonly Default = Layer.effect(State, makeState);
	static readonly clearStaging = (
		...args: Parameters<StateService["clearStaging"]>
	) => State.use((service) => service.clearStaging(...args));
	static readonly decodeInspectionState = (
		...args: Parameters<StateService["decodeInspectionState"]>
	) => State.use((service) => service.decodeInspectionState(...args));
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
}
