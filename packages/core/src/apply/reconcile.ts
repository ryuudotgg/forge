import { Result } from "effect";
import type { ApplyConflict } from "../apply";
import type { ApplyRefusalReason } from "../errors";
import { threeWayMergeText } from "../merge/text";
import type {
	ArtifactBase,
	LockfileArtifact,
	SurfaceMergeKind,
} from "../state-format";
import {
	type LockEffect,
	lastRender,
	lenientBase,
	totalBase,
} from "./decision";
import { mergeSurface, type SurfaceMerge } from "./merge";
import { conflictResolutionFor, policyFor, resolvedByFor } from "./policy";
import { editedFileRefusal } from "./refusals";
import {
	declined,
	keep,
	rebase,
	refuse,
	type Settled,
	set,
	settle,
	type WriteOutcome,
	write,
} from "./write-outcome";

function descriptorsCompatible(
	previous: LockfileArtifact,
	next: LockfileArtifact,
): boolean {
	if (previous.kind !== next.kind) return false;

	const previousBase = previous.base;
	const nextBase = next.base;
	if (previousBase === undefined)
		return (
			nextBase === undefined ||
			nextBase.mergeKind === "text" ||
			(previous.kind === "file" && nextBase.mergeKind === "yaml") ||
			(previous.kind === "surface" && nextBase.mergeKind !== "opaque")
		);

	if (previousBase.mergeKind === "opaque")
		return (
			nextBase === undefined ||
			nextBase.mergeKind === "opaque" ||
			nextBase.mergeKind === "text" ||
			(previous.kind === "file" && nextBase.mergeKind === "yaml")
		);

	return (
		nextBase !== undefined && nextBase.mergeKind === previousBase.mergeKind
	);
}

function lineMergeBase(
	previous: LockfileArtifact,
	next: LockfileArtifact | undefined,
): ArtifactBase | undefined {
	const base = previous.base;
	if (
		base === undefined ||
		next?.base?.mergeKind !== "text" ||
		previous.kind !== next.kind
	)
		return undefined;

	return base.mergeKind === "text" ||
		(base.mergeKind === "opaque" && base.origin !== "adopted")
		? base
		: undefined;
}

const canRebase = (settled: Settled) =>
	settled.file.artifactId !== undefined &&
	settled.observation.next !== undefined;

function rebaseOr(
	settled: Settled,
	base: ArtifactBase,
	before: string,
	reason: ApplyRefusalReason,
	keepUser = canRebase(settled),
): WriteOutcome {
	const { current, file, resolution } = settled;
	const notices = [declined(settled, before, file.content)];
	const rebased =
		resolution === "user" ? rebase(settled, current, base, notices) : undefined;

	return rebased ?? refuse(settled, reason, keepUser);
}

function incompatible(settled: Settled): WriteOutcome {
	const { current, managed, resolution, observation } = settled;
	if (current.hash === lastRender(managed)) return write(settled);
	if (resolution === "forge") return write(settled);

	return rebaseOr(
		settled,
		observation.next?.base ?? {
			hash: observation.nextHash,
			mergeKind: "opaque",
		},
		current.content,
		"managed-file-modified",
	);
}

function storedRender(settled: Settled): WriteOutcome | undefined {
	const { current, managed, observation, file, policy } = settled;
	const previousBase = managed.base;
	if (
		policyFor(policy, file.path) === "forge" ||
		current.hash !== managed.hash ||
		previousBase === undefined ||
		previousBase.hash !== observation.nextHash ||
		observation.base === undefined
	)
		return undefined;

	const stored = lenientBase(managed, observation.base);
	if (Result.isFailure(stored)) return Result.fail(stored.failure);
	if (stored.success !== file.content) return undefined;

	const { next } = observation;
	return keep(settled, {
		...(file.artifactId === undefined || next === undefined
			? {}
			: {
					lock: set(file.artifactId, {
						...next,
						base:
							next.base?.cells || previousBase.cells ? next.base : previousBase,
						hash: current.hash,
					}),
				}),
		guarded: true,
	});
}

interface Rebasable {
	readonly id: string;
	readonly next: LockfileArtifact;
	readonly nextBase: ArtifactBase;
}

function textMerge(
	settled: Settled,
	lineBase: ArtifactBase,
	{ id, next, nextBase }: Rebasable,
): WriteOutcome {
	const { current, managed, resolution, observation, file, policy } = settled;
	if (resolution === "forge") return write(settled);
	if (lineBase.hash === observation.nextHash)
		return keep(settled, {
			lock: set(id, { ...next, hash: managed.hash }),
			guarded: true,
		});

	const stored =
		observation.base === undefined
			? Result.succeed(undefined)
			: lenientBase(managed, observation.base);

	if (Result.isFailure(stored)) return Result.fail(stored.failure);

	const outcome =
		stored.success === undefined
			? undefined
			: threeWayMergeText(stored.success, current.content, file.content);

	if (
		outcome?.kind === "merged" &&
		policy.requests.get(file.path) === undefined
	)
		return outcome.content === current.content
			? keep(settled, {
					lock: set(id, { ...next, hash: managed.hash }),
					guarded: true,
				})
			: write(settled, {
					content: outcome.content,
					lock: {
						_tag: "SetWritten",
						id,
						artifact: next,
						content: outcome.content,
					},
					notices: outcome.combined
						? [{ _tag: "MergedByLine", path: observation.relocated }]
						: [],
				});

	return rebaseOr(
		settled,
		nextBase,
		stored.success ?? current.content,
		stored.success === undefined
			? "managed-base-damaged"
			: "managed-file-modified",
		true,
	);
}

function unchangedRender(settled: Settled): boolean {
	const { managed, observation } = settled;
	const previousBase = managed.base;
	return (
		observation.previous !== undefined &&
		(previousBase === undefined
			? managed.hash === observation.nextHash
			: previousBase.origin !== "adopted" &&
				previousBase.hash === observation.nextHash)
	);
}

function wholeFile(settled: Settled, opaqueBefore: boolean): WriteOutcome {
	const { current, managed, resolution, observation, file } = settled;
	if (resolution === "forge") return write(settled);

	const base = observation.next?.base ?? {
		hash: observation.nextHash,
		mergeKind: "opaque" as const,
	};

	if (unchangedRender(settled)) {
		const rebased = rebase(settled, current, base);
		if (rebased !== undefined) return rebased;
	}

	const before = opaqueBefore
		? totalBase(observation.base, current.content)
		: current.content;

	const showsChange = opaqueBefore || managed.hash !== observation.nextHash;
	const notices = showsChange ? [declined(settled, before, file.content)] : [];
	const rebased =
		resolution === "user" ? rebase(settled, current, base, notices) : undefined;

	return (
		rebased ?? refuse(settled, "managed-file-modified", canRebase(settled))
	);
}

function conflictsOf(settled: Settled, merged: SurfaceMerge) {
	const { resolver, file, policy } = settled;
	const discovered: Array<ApplyConflict> = merged.conflicts.map((draft) => ({
		base: draft.base,
		forge: draft.forge,
		label: draft.label,
		resolvedBy: resolvedByFor(policy, file.path, true),
		user: draft.user,
	}));

	const unresolved = discovered.filter(
		(conflict) =>
			resolver.resolve(file.path, conflict.label, conflict) === undefined,
	);

	return {
		discovered,
		unresolved,
		resolved: discovered.length > 0 && unresolved.length === 0,
	};
}

function forgeSide(
	settled: Settled,
	kind: SurfaceMergeKind | "yaml",
	base: string,
	syntheticBase: boolean,
) {
	const { current, file } = settled;
	const merged = mergeSurface({
		kind,
		path: file.path,
		base,
		current: current.content,
		incoming: file.content,
		resolution: "forge",
		resolveConflict: () => "forge",
		syntheticBase,
	});

	if (Result.isSuccess(merged)) return Result.succeed(merged.success.merged);

	const failure = merged.failure;
	return Result.fail(
		failure._tag === "Fatal"
			? failure.error
			: editedFileRefusal(file.path, failure.reason),
	);
}

function merged(
	settled: Settled,
	kind: SurfaceMergeKind | "yaml",
	base: string,
	syntheticBase: boolean,
	result: SurfaceMerge,
): WriteOutcome {
	const { current, managed, observation, file, resolver } = settled;
	const conflicts = conflictsOf(settled, result);
	if (conflicts.unresolved.length > 0)
		return settle(settled, {
			_tag: "Conflict",
			path: file.path,
			observed: observation.observed,
			conflicts: conflicts.unresolved,
		});

	const keptUser =
		conflicts.resolved &&
		conflicts.discovered.some(
			(conflict) =>
				resolver.resolve(file.path, conflict.label, conflict) === "user",
		);

	const forge = keptUser
		? forgeSide(settled, kind, base, syntheticBase)
		: Result.succeed(undefined);

	if (Result.isFailure(forge)) return Result.fail(forge.failure);

	const notices =
		forge.success === undefined
			? []
			: [declined(settled, result.merged, forge.success)];

	const id = file.artifactId;
	const next = observation.next;
	const unchanged = result.merged === current.content;
	const lock: LockEffect | undefined =
		id === undefined || next === undefined
			? undefined
			: unchanged
				? set(id, { ...next, hash: managed.hash })
				: { _tag: "SetWritten", id, artifact: next, content: result.merged };

	const extra = { ...(lock === undefined ? {} : { lock }), notices };
	return unchanged
		? keep(settled, { ...extra, guarded: true })
		: write(settled, { ...extra, content: result.merged });
}

function surface(
	settled: Settled,
	kind: SurfaceMergeKind | "yaml",
	nextBase: ArtifactBase,
): WriteOutcome {
	const { current, managed, resolution, observation, file, policy, resolver } =
		settled;

	const previousBase = managed.base;
	const syntheticBase =
		previousBase === undefined || previousBase.origin === "adopted";

	const stored = syntheticBase
		? Result.succeed(kind === "json" ? "{}\n" : "")
		: observation.base === undefined
			? Result.succeed(undefined)
			: lenientBase(managed, observation.base);

	if (Result.isFailure(stored)) return Result.fail(stored.failure);

	const base = stored.success;
	if (base === undefined)
		return resolution === "forge"
			? write(settled)
			: rebaseOr(settled, nextBase, current.content, "managed-base-damaged");

	const result = mergeSurface({
		kind,
		path: file.path,
		base,
		current: current.content,
		incoming: file.content,
		resolution: conflictResolutionFor(policy, file.path),
		resolveConflict: (label) =>
			resolver.resolve(file.path, `${file.path} -> ${label}`),
		syntheticBase,
	});

	if (Result.isSuccess(result))
		return merged(settled, kind, base, syntheticBase, result.success);

	const failure = result.failure;
	if (failure._tag === "Fatal") return Result.fail(failure.error);
	if (resolution === "forge") return write(settled);

	return rebaseOr(settled, nextBase, base, failure.reason);
}

export function reconcile(
	settled: Settled,
	unreadableYamlBase: boolean,
): WriteOutcome {
	const { current, managed, observation } = settled;
	const { next } = observation;
	const compatible =
		(next === undefined || descriptorsCompatible(managed, next)) &&
		!unreadableYamlBase;

	if (!compatible) return incompatible(settled);

	const kept = storedRender(settled);
	if (kept !== undefined) return kept;

	const previousBase = managed.base;
	if (
		current.hash === managed.hash &&
		(previousBase === undefined || previousBase.hash === current.hash) &&
		previousBase?.origin !== "adopted"
	)
		return write(settled);

	const lineBase = lineMergeBase(managed, next);
	const id = settled.file.artifactId;
	if (
		lineBase !== undefined &&
		id !== undefined &&
		next !== undefined &&
		next.base !== undefined
	)
		return textMerge(settled, lineBase, { id, next, nextBase: next.base });

	const nextBase = next?.base;
	if (nextBase?.mergeKind !== "yaml" && previousBase?.mergeKind === "opaque")
		return wholeFile(settled, true);

	const kind =
		nextBase?.mergeKind === "yaml" ? "yaml" : previousBase?.mergeKind;

	if (
		nextBase === undefined ||
		kind === undefined ||
		kind === "opaque" ||
		kind === "text"
	)
		return wholeFile(settled, false);

	return surface(settled, kind, nextBase);
}
