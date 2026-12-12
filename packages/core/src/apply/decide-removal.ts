import { Result } from "effect";
import type { ApplyRefusal } from "../apply";
import { type ApplyRefusalReason, ForgeError } from "../errors";
import type { LockfileArtifact } from "../state-format";
import {
	type CurrentFile,
	type CurrentRead,
	type Decided,
	type Decision,
	lastRender,
	lenientBase,
	type Notice,
	type Observed,
} from "./decision";
import { surfaceResidue } from "./merge";
import type { RemovalObservation } from "./observe";
import {
	type Policy,
	policyFor,
	type Resolver,
	resolvedByFor,
	resolver,
} from "./policy";

type Outcome = Result.Result<Decided, ForgeError>;

interface Removal {
	readonly observation: RemovalObservation;
	readonly policy: Policy;
	readonly relocate: (path: string) => string;
	readonly ledger: Resolver;
	readonly observed: Observed;
}

function decided(removal: Removal, decision: Decision): Outcome {
	return Result.succeed({ decision, consumed: [...removal.ledger.consumed] });
}

function remove(removal: Removal, notices: ReadonlyArray<Notice> = []) {
	const { subject, current } = removal.observation;
	const managed = subject.previous !== undefined;
	return decided(removal, {
		_tag: "Remove",
		path: subject.path,
		observed: removal.observed,
		read: current,
		notices,
		guard: drift(
			removal,
			managed ? "managed-file-modified" : "unmanaged-file-exists",
			!managed,
		),
	});
}

function drift(
	removal: Removal,
	reason: ApplyRefusalReason,
	keepUser: boolean,
): ApplyRefusal {
	const { path } = removal.observation.subject;
	return {
		path,
		reason,
		operation: "removal",
		resolvedBy: resolvedByFor(removal.policy, path, keepUser),
	};
}

function retain(removal: Removal) {
	const { path } = removal.observation.subject;
	return decided(removal, {
		_tag: "Keep",
		path,
		observed: removal.observed,
		notices: [{ _tag: "Retained", path: removal.relocate(path) }],
	});
}

function refuse(
	removal: Removal,
	reason: ApplyRefusalReason,
	keepUser: boolean,
) {
	return decided(removal, {
		_tag: "Refuse",
		path: removal.observation.subject.path,
		observed: removal.observed,
		refusal: drift(removal, reason, keepUser),
	});
}

function readFile(
	path: string,
	current: CurrentRead,
): Result.Result<CurrentFile, ForgeError> {
	if (current._tag === "Read") return Result.succeed(current.file);
	if (current._tag === "Failed") return Result.fail(current.error);
	return Result.fail(new ForgeError({ path, message: "Removal Read Skipped" }));
}

function unmanaged(removal: Removal): Outcome {
	const policy = policyFor(removal.policy, removal.observation.subject.path);
	if (policy === "forge") return remove(removal);
	if (policy === "user") return retain(removal);

	return refuse(removal, "unmanaged-file-exists", true);
}

function departing(
	removal: Removal,
	previous: LockfileArtifact,
	file: CurrentFile,
): Outcome {
	const { subject, base } = removal.observation;
	if (file.hash === lastRender(previous)) return remove(removal);

	const descriptor = previous.base;
	if (descriptor === undefined || base === undefined)
		return remove(removal, [
			{
				_tag: "Dropped",
				path: removal.relocate(subject.path),
				lines: file.content,
			},
		]);

	const stored = lenientBase(previous, base);
	if (Result.isFailure(stored)) return Result.fail(stored.failure);

	const residue =
		stored.success === undefined ||
		descriptor.mergeKind === "opaque" ||
		descriptor.mergeKind === "text" ||
		descriptor.mergeKind === "yaml"
			? undefined
			: surfaceResidue(
					descriptor.mergeKind,
					subject.path,
					stored.success,
					file.content,
				);

	const lines =
		residue !== undefined && Result.isSuccess(residue) && residue.success !== ""
			? residue.success
			: file.content;

	return remove(removal, [
		{ _tag: "Dropped", path: removal.relocate(subject.path), lines },
	]);
}

function residual(
	removal: Removal,
	previous: LockfileArtifact,
	file: CurrentFile,
	resolution: string | undefined,
): Outcome {
	const { subject, base } = removal.observation;
	const descriptor = previous.base;
	if (
		descriptor === undefined ||
		base === undefined ||
		descriptor.mergeKind === "opaque" ||
		descriptor.mergeKind === "yaml" ||
		descriptor.mergeKind === "text"
	)
		return refuse(removal, "managed-file-modified", false);

	const stored = lenientBase(previous, base);
	if (Result.isFailure(stored)) return Result.fail(stored.failure);
	if (stored.success === undefined)
		return resolution === "user"
			? retain(removal)
			: refuse(removal, "managed-base-damaged", true);

	const residue = surfaceResidue(
		descriptor.mergeKind,
		subject.path,
		stored.success,
		file.content,
	);

	if (Result.isFailure(residue))
		return residue.failure._tag === "Fatal"
			? Result.fail(residue.failure.error)
			: refuse(removal, residue.failure.reason, false);

	if (residue.success === "") return remove(removal);

	return decided(removal, {
		_tag: "Write",
		path: subject.path,
		observed: removal.observed,
		content: residue.success,
		operation: "removal",
		guard: drift(removal, "managed-file-modified", false),
	});
}

function isClean(previous: LockfileArtifact, hash: string): boolean {
	const base = previous.base;
	return (
		(hash === previous.hash && (base === undefined || base.hash === hash)) ||
		(base !== undefined &&
			(base.mergeKind === "text" ||
				(base.mergeKind === "opaque" && base.origin !== "adopted")) &&
			base.hash === hash)
	);
}

function managed(
	removal: Removal,
	previous: LockfileArtifact,
	resolve: () => string | undefined,
): Outcome {
	const { subject, current } = removal.observation;
	const read = readFile(subject.path, current);
	if (Result.isFailure(read)) return Result.fail(read.failure);

	const file = read.success;
	const resolution = resolve();
	if (previous.base?.origin === "adopted") {
		if (resolution === "forge") return remove(removal);
		if (subject.inRemovedRoot) return retain(removal);
		return refuse(removal, "managed-file-modified", false);
	}

	if (isClean(previous, file.hash)) return remove(removal);
	if (resolution === "forge") return remove(removal);
	if (subject.inRemovedRoot) return retain(removal);

	return residual(removal, previous, file, resolution);
}

export function decideRemoval(
	observation: RemovalObservation,
	policy: Policy,
	relocate: (path: string) => string,
): Outcome {
	const { subject, current } = observation;
	const { path, previous } = subject;
	const ledger = resolver(policy);
	const removal: Removal = {
		observation,
		policy,
		relocate,
		ledger,
		observed:
			current._tag === "Read"
				? { _tag: "Present", file: current.file }
				: { _tag: "Unread" },
	};

	if (previous === undefined) return unmanaged(removal);
	if (previous.owner === "user") return retain(removal);
	if (previous.update === "starter") {
		const read = readFile(subject.path, current);
		if (Result.isFailure(read)) return Result.fail(read.failure);
		if (read.success.hash !== lastRender(previous)) return retain(removal);
	}

	if (subject.departing) {
		const read = readFile(subject.path, current);
		if (Result.isFailure(read)) return Result.fail(read.failure);

		ledger.resolve(path);
		return departing(removal, previous, read.success);
	}

	if (subject.inRemovedRoot && subject.generated) return remove(removal);
	if (subject.attribute === "module-marker" && subject.atRemovedRoot)
		return remove(removal);

	return managed(removal, previous, () => ledger.resolve(path));
}
