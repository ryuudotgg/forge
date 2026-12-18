import { Result } from "effect";
import type { ApplyRefusal, PlannedWrite } from "../apply";
import { type ApplyRefused, ForgeError } from "../errors";
import { withinPackageKeys } from "../package-cells";
import type { ArtifactBase, LockfileArtifact } from "../state-format";
import type {
	CurrentFile,
	Decided,
	Decision,
	LockEffect,
	Notice,
} from "./decision";
import type { WriteObservation } from "./observe";
import {
	type Policy,
	type Resolver,
	resolutions,
	resolvedByFor,
} from "./policy";

export type WriteOutcome = Result.Result<Decided, ForgeError | ApplyRefused>;

export interface Writing {
	readonly observation: WriteObservation;
	readonly policy: Policy;
	readonly resolver: Resolver;
	readonly file: PlannedWrite;
}

export interface Settled extends Writing {
	readonly current: CurrentFile;
	readonly managed: LockfileArtifact;
	readonly resolution: string | undefined;
}

export function settle(writing: Writing, decision: Decision): WriteOutcome {
	return Result.succeed({
		decision,
		consumed: [...writing.resolver.consumed],
	});
}

export function guardOf(writing: Writing): ApplyRefusal {
	const { observation, policy, file } = writing;
	const marker = observation.attribute === "module-marker";
	if (observation.observed._tag === "Absent")
		return {
			path: file.path,
			reason: "unmanaged-file-exists",
			operation: "write",
			resolvedBy: resolvedByFor(
				policy,
				file.path,
				!marker &&
					(file.artifactId === undefined || observation.next !== undefined),
			),
		};

	const resolvedBy = policy.whole === "refuse" ? resolutions : [policy.whole];
	return {
		path: file.path,
		reason: "managed-file-modified",
		operation: "write",
		resolvedBy: marker
			? resolvedBy.filter((resolution) => resolution !== "user")
			: resolvedBy,
	};
}

export function write(
	writing: Writing,
	extra: {
		readonly content?: string;
		readonly lock?: LockEffect;
		readonly notices?: ReadonlyArray<Notice>;
	} = {},
): WriteOutcome {
	const { packageKeys, path } = writing.file;
	const { observed } = writing.observation;
	const content = extra.content ?? writing.file.content;
	if (
		packageKeys &&
		(observed._tag !== "Present" ||
			!withinPackageKeys(observed.file.content, content, packageKeys))
	)
		return Result.fail(
			new ForgeError({
				path,
				message: `Forge can't limit changes in ${path} to the selected keys. Check the file or run forge update without --only.`,
			}),
		);

	return settle(writing, {
		_tag: "Write",
		path: writing.file.path,
		observed: writing.observation.observed,
		content,
		operation: "write",
		guard: guardOf(writing),
		...(extra.lock === undefined ? {} : { lock: extra.lock }),
		...(extra.notices === undefined ? {} : { notices: extra.notices }),
	});
}

export function keep(
	writing: Writing,
	extra: {
		readonly lock?: LockEffect;
		readonly notices?: ReadonlyArray<Notice>;
		readonly guarded?: boolean;
	} = {},
): WriteOutcome {
	const { guarded, ...rest } = extra;
	return settle(writing, {
		_tag: "Keep",
		path: writing.file.path,
		observed: writing.observation.observed,
		...rest,
		...(guarded === true ? { guard: guardOf(writing) } : {}),
	});
}

export function refuse(
	writing: Writing,
	reason: ApplyRefusal["reason"],
	keepUser: boolean,
): WriteOutcome {
	const { path } = writing.file;
	return settle(writing, {
		_tag: "Refuse",
		path,
		observed: writing.observation.observed,
		refusal: {
			path,
			reason,
			operation: "write",
			resolvedBy: resolvedByFor(writing.policy, path, keepUser),
		},
	});
}

export function declined(
	writing: Writing,
	before: string,
	after: string,
): Notice {
	return {
		_tag: "Declined",
		path: writing.observation.relocated,
		before,
		after,
	};
}

export function set(
	id: string,
	artifact: LockfileArtifact,
	preservedBase?: string,
): LockEffect {
	return preservedBase === undefined
		? { _tag: "Set", id, artifact }
		: { _tag: "Set", id, artifact, preservedBase };
}

function rebasedLock(
	writing: Writing,
	current: CurrentFile,
	base: ArtifactBase,
): LockEffect | undefined {
	const { next } = writing.observation;
	const id = writing.file.artifactId;
	return id === undefined || next === undefined
		? undefined
		: set(id, { ...next, base, hash: current.hash });
}

export function rebase(
	writing: Writing,
	current: CurrentFile,
	base: ArtifactBase,
	notices: ReadonlyArray<Notice> = [],
): WriteOutcome | undefined {
	const lock = rebasedLock(writing, current, base);
	return lock === undefined
		? undefined
		: keep(writing, { lock, notices, guarded: true });
}
