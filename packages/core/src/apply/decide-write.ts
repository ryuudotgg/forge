import { Result } from "effect";
import type { ForgeError } from "../errors";
import { appendMissingLines } from "../merge/lines";
import { threeWayMergeYaml } from "../merge/yaml";
import {
	type ArtifactBase,
	fittedArtifact,
	type LockfileArtifact,
} from "../state-format";
import {
	type CurrentFile,
	type LockEffect,
	lastRender,
	lenientBase,
	strictBase,
} from "./decision";
import type { WriteObservation } from "./observe";
import { type Policy, resolver } from "./policy";
import { reconcile } from "./reconcile";
import {
	declined,
	guardOf,
	keep,
	rebase,
	refuse,
	set,
	settle,
	type WriteOutcome,
	type Writing,
	write,
} from "./write-outcome";

export interface StarterGroup {
	readonly grouped: boolean;
	readonly installed: boolean;
	readonly paths: ReadonlyArray<string>;
	readonly heldBy: ReadonlyArray<string>;
}

function missing(writing: Writing, held: boolean) {
	const { starter, managed, nextHash } = writing.observation;
	if (starter === undefined || !held) return write(writing);
	if (managed !== undefined)
		return keep(writing, {
			lock: set(starter.artifactId, {
				...starter.next,
				hash: lastRender(managed) ?? nextHash,
				owner: "user",
			}),
		});

	if (writing.file.group?.companion === true)
		return keep(writing, { lock: { _tag: "Drop", id: starter.artifactId } });

	return write(writing, {
		lock: set(starter.artifactId, { ...starter.next, owner: "user" }),
	});
}

function writeOnce(writing: Writing): WriteOutcome {
	const { managed, next, planned, base } = writing.observation;
	const id = writing.file.artifactId;
	if (id === undefined) return keep(writing);
	if (managed === undefined)
		return keep(writing, { lock: { _tag: "Drop", id } });

	const preserved = fittedArtifact({
		...(next?.generated === true ? { generated: true } : {}),
		...(managed.base === undefined ? {} : { base: managed.base }),
		definitionIds: managed.definitionIds,
		hash: managed.hash,
		kind: next?.kind ?? managed.kind,
		path: planned.path,
	});

	if (managed.base === undefined || base === undefined)
		return keep(writing, { lock: set(id, preserved) });

	const stored = strictBase(managed, base);
	if (Result.isFailure(stored)) return Result.fail(stored.failure);

	return keep(writing, { lock: set(id, preserved, stored.success) });
}

function startedFrom(
	writing: Writing,
	current: CurrentFile,
	held: boolean,
): WriteOutcome {
	const { starter, managed, nextHash } = writing.observation;
	if (starter === undefined) return keep(writing);
	if (!held)
		return current.hash === nextHash
			? keep(writing, { guarded: true })
			: write(writing);

	return settle(writing, {
		_tag: "Release",
		path: writing.file.path,
		observed: writing.observation.observed,
		groupKey: starter.groupKey,
		guard: guardOf(writing),
		lock: set(starter.artifactId, {
			...starter.next,
			hash: lastRender(managed) ?? nextHash,
			owner: "user",
		}),
	});
}

function appended(writing: Writing, current: CurrentFile): WriteOutcome {
	const { next } = writing.observation;
	const id = writing.file.artifactId;
	const adopted = appendMissingLines(current.content, writing.file.content);
	const lock: LockEffect | undefined =
		id === undefined || next === undefined
			? undefined
			: { _tag: "SetWritten", id, artifact: next, content: adopted };

	if (adopted !== current.content)
		return write(writing, {
			content: adopted,
			...(lock === undefined ? {} : { lock }),
		});

	return keep(writing, {
		...(lock === undefined ? {} : { lock }),
		guarded: true,
	});
}

function adoptedBase(
	next: LockfileArtifact,
	current: CurrentFile,
): ArtifactBase {
	return {
		hash: current.hash,
		mergeKind: next.base?.mergeKind ?? "opaque",
		origin: "adopted",
	};
}

function unmanaged(
	writing: Writing,
	current: CurrentFile,
	resolution: string | undefined,
): WriteOutcome {
	const { attribute, next } = writing.observation;
	const { file, policy } = writing;
	const marker = attribute === "module-marker";
	if (resolution === "forge") return write(writing);
	if (
		attribute === "appends-when-unmanaged" &&
		next?.base?.mergeKind === "lines" &&
		policy.requests.get(file.path)?.resolution !== "user"
	)
		return appended(writing, current);

	if (resolution === "user" && !marker) {
		const notice = declined(writing, current.content, file.content);
		if (file.artifactId === undefined)
			return keep(writing, { notices: [notice], guarded: true });

		if (next?.base?.mergeKind === "text") {
			const rebased = rebase(writing, current, next.base, [notice]);
			if (rebased !== undefined) return rebased;
		} else if (next !== undefined)
			return keep(writing, {
				lock: set(
					file.artifactId,
					{ ...next, hash: current.hash, base: adoptedBase(next, current) },
					current.content,
				),
				notices: [notice],
				guarded: true,
			});
	}

	return refuse(
		writing,
		"unmanaged-file-exists",
		!marker && (file.artifactId === undefined || next !== undefined),
	);
}

function unreadableYamlBase(
	writing: Writing,
	managed: LockfileArtifact,
): Result.Result<boolean, ForgeError> {
	const { next, base } = writing.observation;
	const previous = managed.base;
	if (
		previous === undefined ||
		previous.mergeKind !== "opaque" ||
		previous.origin === "adopted" ||
		next?.base?.mergeKind !== "yaml" ||
		base === undefined
	)
		return Result.succeed(false);

	const stored = lenientBase(managed, base);
	return Result.map(
		stored,
		(content) =>
			content !== undefined &&
			threeWayMergeYaml(content, content, content) === undefined,
	);
}

function present(
	writing: Writing,
	current: CurrentFile,
	held: boolean,
): WriteOutcome {
	const { managed, next, nextHash, attribute } = writing.observation;
	const { file } = writing;
	const resolution = writing.resolver.resolve(file.path);

	if (
		managed?.owner === "user" &&
		file.artifactId !== undefined &&
		next !== undefined
	)
		return keep(writing, {
			lock: set(file.artifactId, {
				...next,
				hash: managed.hash,
				owner: "user",
			}),
		});

	if (file.update === "write-once") return writeOnce(writing);
	if (writing.observation.starter !== undefined)
		return startedFrom(writing, current, held);

	const unreadable =
		managed === undefined
			? Result.succeed(false)
			: unreadableYamlBase(writing, managed);

	if (Result.isFailure(unreadable)) return Result.fail(unreadable.failure);
	if (current.hash === nextHash)
		return keep(writing, {
			...(file.artifactId === undefined || next === undefined
				? {}
				: { lock: set(file.artifactId, { ...next, hash: nextHash }) }),
			guarded: true,
		});

	if (managed === undefined) return unmanaged(writing, current, resolution);
	if (attribute === "module-marker") return write(writing);

	return reconcile(
		{ ...writing, current, managed, resolution },
		unreadable.success,
	);
}

type StarterPolicy = "skip" | "held" | undefined;

export function decideWrite(
	observation: WriteObservation,
	policy: Policy,
	starterPolicy: StarterPolicy,
): WriteOutcome {
	const writing: Writing = {
		observation,
		policy,
		resolver: resolver(policy),
		file: observation.file,
	};

	const { observed, starter } = observation;
	if (starterPolicy === "skip" && starter !== undefined)
		return keep(writing, { lock: { _tag: "Drop", id: starter.artifactId } });

	if (observed._tag === "Absent")
		return missing(writing, starterPolicy === "held");

	if (observed._tag === "Unread") return keep(writing);

	return present(writing, observed.file, starterPolicy === "held");
}

export function starterGroups(
	observations: ReadonlyArray<WriteObservation>,
): ReadonlyMap<string, StarterGroup> {
	const groups = new Map<
		string,
		{
			grouped: boolean;
			installed: boolean;
			paths: Array<string>;
			heldBy: Array<string>;
		}
	>();

	for (const observation of observations) {
		const { starter, observed, managed, nextHash, file } = observation;
		if (starter === undefined) continue;

		const group = groups.get(starter.groupKey) ?? {
			grouped: file.group !== undefined,
			installed: false,
			paths: [],
			heldBy: [],
		};

		groups.set(starter.groupKey, group);
		if (managed !== undefined) group.installed = true;
		if (observed._tag !== "Present") continue;

		group.paths.push(observation.relocated);

		if (
			managed?.owner === "user" ||
			(observed.file.hash !== nextHash &&
				observed.file.hash !== lastRender(managed))
		)
			group.heldBy.push(observation.relocated);
	}

	return groups;
}

export function starterPolicy(
	groups: ReadonlyMap<string, StarterGroup>,
	observation: WriteObservation,
	customized: ReadonlySet<string>,
): StarterPolicy {
	if (observation.starter === undefined) return undefined;

	const group = groups.get(observation.starter.groupKey);
	if (group === undefined) return undefined;

	const entry = observation.planned.group?.entry;
	if (!group.installed && entry !== undefined && customized.has(entry))
		return "skip";

	return group.heldBy.length > 0 ? "held" : undefined;
}
