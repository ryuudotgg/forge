import { basename, dirname } from "node:path";
import { Effect, FileSystem } from "effect";
import type {
	ApplyOptions,
	ApplyPlan,
	ApplyRefusal,
	PlannedWrite,
} from "../apply";
import { artifactFilePath, artifactModuleId } from "../artifact-id";
import { ApplyRefused, ForgeError } from "../errors";
import {
	type DirectoryMove,
	previousLockfileAtNextRoots,
	relocatePath,
	rootChanges,
	sourcePath,
} from "../relocation";
import { buildArtifactIndex, State } from "../state";
import type { Lockfile, LockfileArtifact, Manifest } from "../state-format";
import {
	type FileAttribute,
	removalAttribute,
	writeAttribute,
} from "./attributes";
import type { BaseRead, CurrentFile, CurrentRead, Observed } from "./decision";
import {
	ensureContained,
	hashContent,
	holdsModule,
	pathExists,
	readText,
} from "./disk";
import { inRemovedRoot, makePolicy, type Policy, policyFor } from "./policy";
import { preflightMessage } from "./refusals";

export interface Setting {
	readonly projectRoot: string;
	readonly target: string;
	readonly plan: ApplyPlan;
	readonly policy: Policy;
	readonly previousLockfile: Lockfile;
	readonly previousManifest: Manifest;
	readonly previousByPath: ReadonlyMap<string, LockfileArtifact>;
	readonly previousById: ReadonlyMap<string, LockfileArtifact>;
	readonly pending: ReadonlyArray<DirectoryMove>;
	readonly relocate: (path: string) => string;
	readonly departing: ReadonlySet<string>;
	readonly committedPaths: ReadonlySet<string>;
	readonly removalRelocations: ReadonlyArray<readonly [string, string]>;
	readonly generatedRemovals: ReadonlySet<string>;
}

export interface RemovalSubject {
	readonly planned: string;
	readonly path: string;
	readonly attribute: FileAttribute | undefined;
	readonly previous: LockfileArtifact | undefined;
	readonly generated: boolean;
	readonly departing: boolean;
	readonly inRemovedRoot: boolean;
	readonly atRemovedRoot: boolean;
}

export interface RemovalObservation {
	readonly subject: RemovalSubject;
	readonly current: CurrentRead;
	readonly base: BaseRead | undefined;
}

export interface StarterSubject {
	readonly artifactId: string;
	readonly groupKey: string;
	readonly next: LockfileArtifact;
}

export interface WriteObservation {
	readonly planned: PlannedWrite;
	readonly file: PlannedWrite;
	readonly attribute: FileAttribute | undefined;
	readonly observed: Observed;
	readonly nextHash: string;
	readonly previous: LockfileArtifact | undefined;
	readonly managed: LockfileArtifact | undefined;
	readonly next: LockfileArtifact | undefined;
	readonly starter: StarterSubject | undefined;
	readonly base: BaseRead | undefined;
	readonly relocated: string;
}

const occupied = (path: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		return yield* fs.readDirectory(dirname(path)).pipe(
			Effect.map((entries) => entries.includes(basename(path))),
			Effect.catchTag("PlatformError", (cause) =>
				cause.reason._tag === "NotFound"
					? Effect.succeed(false)
					: Effect.fail(
							new ForgeError({ path, message: "File Read Failed", cause }),
						),
			),
		);
	});

const checkMove = Effect.fn("Apply.checkMove")(function* (
	projectRoot: string,
	move: DirectoryMove,
) {
	const from = yield* ensureContained(projectRoot, move.from);
	const to = yield* ensureContained(projectRoot, move.to);
	const sourceExists = yield* occupied(from);
	const destinationExists = yield* occupied(to);
	if (
		!sourceExists &&
		destinationExists &&
		(yield* holdsModule(to, move.moduleId))
	)
		return "done";

	if (destinationExists) return "move-destination-exists";
	if (!sourceExists || !(yield* holdsModule(from, move.moduleId)))
		return "move-source-missing";

	return "pending";
});

const pendingMoves = Effect.fn("Apply.pendingMoves")(function* (
	projectRoot: string,
	plan: ApplyPlan,
	previousManifest: Manifest,
) {
	const changes = rootChanges(previousManifest.modules, plan.manifest.modules);
	const pending: Array<DirectoryMove> = [];
	const refusals: Array<ApplyRefusal> = [];
	for (const move of plan.directoryMoves ?? []) {
		const change = changes.get(move.moduleId);
		if (change?.from !== move.from || change.to !== move.to)
			return yield* Effect.die(
				new Error(`Directory Move Mismatch: ${move.from}`),
			);

		const state = yield* checkMove(projectRoot, move);
		if (state === "pending") pending.push(move);
		else if (state !== "done")
			refusals.push({
				path: state === "move-destination-exists" ? move.to : move.from,
				reason: state,
				operation: "write",
				resolvedBy: [],
			});
	}

	if (refusals.length > 0)
		return yield* new ApplyRefused({
			path: "directories",
			message: preflightMessage(refusals, []),
			preflight: {
				refusals,
				hasConflicts: false,
				hasManagedRefusals: false,
				hasUnmanagedRefusals: true,
				hasManagedRemovals: false,
				hasUnmanagedRemovals: false,
			},
		});

	return pending;
});

function rejectReusedSources(
	plan: ApplyPlan,
	pending: ReadonlyArray<DirectoryMove>,
) {
	for (const path of [
		...plan.writes.map((write) => write.path),
		...plan.removals,
	]) {
		const move = pending.find(
			(move) => path === move.from || path.startsWith(`${move.from}/`),
		);

		if (move !== undefined)
			return Effect.die(
				new Error(`Directory Move Source Reused: ${move.from}`),
			);
	}

	return Effect.void;
}

export const settingOf = Effect.fn("Apply.settingOf")(function* (
	projectRoot: string,
	plan: ApplyPlan,
	options: ApplyOptions,
	target: string,
) {
	const previousLockfile = yield* State.readLockfile(projectRoot);
	const previousManifest = yield* State.readManifestOrDefault(projectRoot);
	yield* State.refuseOlderCli(projectRoot, previousManifest);

	const index = buildArtifactIndex(
		previousLockfileAtNextRoots(
			previousLockfile,
			previousManifest.modules,
			plan.manifest.modules,
		),
	);

	const pending = yield* pendingMoves(projectRoot, plan, previousManifest);
	yield* rejectReusedSources(plan, pending);

	const installed = new Set(
		plan.manifest.installs.map((install) => install.definitionId),
	);

	const moved = new Map(pending.map((move) => [move.moduleId, move]));
	return {
		projectRoot,
		target,
		plan,
		policy: makePolicy(
			options.resolutionPolicy,
			plan.removedRoots,
			options.conflictResolutions,
		),
		previousLockfile,
		previousManifest,
		previousByPath: index.byPath,
		previousById: index.byId,
		pending,
		relocate: (path) => relocatePath(path, moved),
		departing: new Set(
			(options.departing?.definitionIds ?? []).filter(
				(id) => !installed.has(id),
			),
		),
		committedPaths: new Set(options.departing?.committedPaths ?? []),
		removalRelocations: Object.entries(plan.removalRootRelocations ?? {}).sort(
			([left], [right]) => right.length - left.length,
		),
		generatedRemovals: new Set(plan.generatedRemovals ?? []),
	} satisfies Setting;
});

const readCurrent = Effect.fn("Apply.readCurrent")(function* (
	fullPath: string,
	path: string,
) {
	const { bom, content } = yield* readText(fullPath, path);
	return {
		bom,
		content,
		hash: yield* hashContent(content),
	} satisfies CurrentFile;
});

const readBase = (projectRoot: string, hash: string) =>
	Effect.result(State.readBase(projectRoot, hash));

function removalSubject(setting: Setting, planned: string): RemovalSubject {
	const { plan, previousByPath, pending, policy } = setting;
	const relocation = setting.removalRelocations.find(([previousRoot]) =>
		planned.startsWith(`${previousRoot}/`),
	);

	const path = sourcePath(
		relocation === undefined
			? planned
			: `${relocation[1]}${planned.slice(relocation[0].length)}`,
		pending,
	);

	const indexed = previousByPath.get(planned);
	const previous = indexed === undefined ? undefined : { ...indexed, path };
	return {
		planned,
		path,
		attribute: removalAttribute(plan.attributes, planned, path),
		previous,
		generated:
			previous?.generated === true || setting.generatedRemovals.has(planned),
		departing:
			previous !== undefined &&
			setting.departing.size > 0 &&
			setting.committedPaths.has(path) &&
			previous.definitionIds.length > 0 &&
			previous.definitionIds.every((id) => setting.departing.has(id)),
		inRemovedRoot: inRemovedRoot(policy, path),
		atRemovedRoot: (plan.removedRoots ?? []).includes(dirname(path)),
	};
}

function readsRemoval(setting: Setting, subject: RemovalSubject): boolean {
	const { previous, path } = subject;
	if (previous === undefined)
		return policyFor(setting.policy, path) === "forge";

	return previous.owner !== "user";
}

export const observeRemoval = Effect.fn("Apply.observeRemoval")(function* (
	setting: Setting,
	planned: string,
) {
	const subject = removalSubject(setting, planned);
	const fullPath = yield* ensureContained(setting.projectRoot, subject.path);
	if (subject.attribute === "user-owned") return undefined;
	if (!(yield* pathExists(fullPath, subject.path))) return undefined;

	const current: CurrentRead = !readsRemoval(setting, subject)
		? { _tag: "Unread" }
		: yield* readCurrent(fullPath, subject.path).pipe(
				Effect.match({
					onFailure: (error) => ({ _tag: "Failed" as const, error }),
					onSuccess: (file) => ({ _tag: "Read" as const, file }),
				}),
			);

	const base = subject.previous?.base;
	return {
		subject,
		current,
		base:
			base === undefined ||
			current._tag === "Unread" ||
			base.origin === "adopted" ||
			(base.mergeKind !== "json" &&
				base.mergeKind !== "env" &&
				base.mergeKind !== "lines")
				? undefined
				: yield* readBase(setting.projectRoot, base.hash),
	} satisfies RemovalObservation;
});

function lockedArtifacts(
	setting: Setting,
	planned: PlannedWrite,
	path: string,
) {
	const { plan, previousByPath, previousById } = setting;
	const indexed = previousByPath.get(planned.path);
	const moduleId = artifactModuleId(planned.artifactId ?? "");
	const moduleRoot =
		moduleId === undefined ? undefined : plan.manifest.modules[moduleId]?.root;

	const mismatched =
		moduleRoot !== undefined &&
		artifactFilePath(planned.artifactId ?? "")?.startsWith(`${moduleRoot}/`) ===
			true &&
		artifactFilePath(planned.artifactId ?? "") !== planned.path;

	const previous =
		mismatched || indexed === undefined ? undefined : { ...indexed, path };

	const byId =
		mismatched || planned.artifactId === undefined
			? undefined
			: previousById.get(planned.artifactId);

	const next =
		planned.artifactId === undefined
			? undefined
			: plan.lockfile.artifacts[planned.artifactId];

	return {
		previous,
		managed: previous ?? (byId === undefined ? undefined : { ...byId, path }),
		next: next === undefined ? undefined : { ...next },
	};
}

function readsBase(
	write: PlannedWrite,
	locked: {
		readonly managed: LockfileArtifact | undefined;
		readonly next: LockfileArtifact | undefined;
	},
	current: CurrentFile,
	nextHash: string,
) {
	const base = locked.managed?.base;
	if (base === undefined) return false;
	if (write.update === "write-once") return true;
	if (current.hash === nextHash)
		return (
			base.mergeKind === "opaque" &&
			base.origin !== "adopted" &&
			locked.next?.base?.mergeKind === "yaml"
		);

	const cleanRender =
		current.hash === locked.managed?.hash &&
		base.hash === current.hash &&
		base.origin !== "adopted";

	if (cleanRender)
		return (
			base.mergeKind === "opaque" && locked.next?.base?.mergeKind === "yaml"
		);

	return (
		base.origin !== "adopted" ||
		base.mergeKind === "opaque" ||
		base.mergeKind === "text" ||
		base.hash === nextHash
	);
}

export const observeWrite = Effect.fn("Apply.observeWrite")(function* (
	setting: Setting,
	planned: PlannedWrite,
) {
	const file = { ...planned, path: sourcePath(planned.path, setting.pending) };
	const fullPath = yield* ensureContained(setting.projectRoot, file.path);
	const exists = yield* pathExists(fullPath, file.path);
	const attribute = writeAttribute(
		setting.plan.attributes,
		setting.plan.manifest,
		planned,
	);

	const observed: Observed = !exists
		? { _tag: "Absent" }
		: attribute === "user-owned"
			? { _tag: "Unread" }
			: { _tag: "Present", file: yield* readCurrent(fullPath, file.path) };

	const { previous, managed, next } = lockedArtifacts(
		setting,
		planned,
		file.path,
	);

	const nextHash = yield* hashContent(file.content);
	return {
		planned,
		file,
		attribute,
		observed,
		nextHash,
		previous,
		managed,
		next,
		starter:
			file.update !== "starter" ||
			file.artifactId === undefined ||
			next === undefined
				? undefined
				: {
						artifactId: file.artifactId,
						groupKey: file.group?.key ?? file.artifactId,
						next,
					},
		base:
			observed._tag !== "Present" ||
			managed?.base === undefined ||
			!readsBase(file, { managed, next }, observed.file, nextHash)
				? undefined
				: yield* readBase(setting.projectRoot, managed.base.hash),
		relocated: setting.relocate(file.path),
	} satisfies WriteObservation;
});
