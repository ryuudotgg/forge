import { Result } from "effect";
import type { ApplyConflict, ApplyRefusal } from "../apply";
import { type BaseUnreadable, ForgeError } from "../errors";
import type { LockfileArtifact } from "../state-format";

export interface CurrentFile {
	readonly content: string;
	readonly hash: string;
	readonly bom: boolean;
}

export type Observed =
	| { readonly _tag: "Absent" }
	| { readonly _tag: "Unread" }
	| { readonly _tag: "Present"; readonly file: CurrentFile };

export type BaseRead = Result.Result<string, BaseUnreadable | ForgeError>;

export type CurrentRead =
	| { readonly _tag: "Read"; readonly file: CurrentFile }
	| { readonly _tag: "Unread" }
	| { readonly _tag: "Failed"; readonly error: ForgeError };

export type LockEffect =
	| { readonly _tag: "Drop"; readonly id: string }
	| {
			readonly _tag: "Set";
			readonly id: string;
			readonly artifact: LockfileArtifact;
			readonly preservedBase?: string;
	  }
	| {
			readonly _tag: "SetWritten";
			readonly id: string;
			readonly artifact: LockfileArtifact;
			readonly content: string;
	  };

export type Notice =
	| { readonly _tag: "Retained"; readonly path: string }
	| { readonly _tag: "Dropped"; readonly path: string; readonly lines: string }
	| { readonly _tag: "MergedByLine"; readonly path: string }
	| {
			readonly _tag: "Declined";
			readonly path: string;
			readonly before: string;
			readonly after: string;
	  };

interface Common {
	readonly path: string;
	readonly observed: Observed;
	readonly lock?: LockEffect;
	readonly notices?: ReadonlyArray<Notice>;
	readonly guard?: ApplyRefusal;
}

export type Decision = Common &
	(
		| {
				readonly _tag: "Write";
				readonly content: string;
				readonly operation: "removal" | "write";
		  }
		| {
				readonly _tag: "Remove";
				readonly read: CurrentRead;
		  }
		| { readonly _tag: "Keep" }
		| { readonly _tag: "Release"; readonly groupKey: string }
		| { readonly _tag: "Refuse"; readonly refusal: ApplyRefusal }
		| {
				readonly _tag: "Conflict";
				readonly conflicts: ReadonlyArray<ApplyConflict>;
		  }
	);

export interface Decided {
	readonly decision: Decision;
	readonly consumed: ReadonlyArray<string>;
}

function baseFailure(artifact: LockfileArtifact, cause: unknown) {
	return new ForgeError({
		path: artifact.path,
		message: `Managed Base Read Failed: ${artifact.path}`,
		cause,
	});
}

export function lenientBase(
	artifact: LockfileArtifact,
	read: BaseRead,
): Result.Result<string | undefined, ForgeError> {
	if (Result.isSuccess(read)) return Result.succeed(read.success);
	if (read.failure._tag === "BaseUnreadable") return Result.succeed(undefined);
	return Result.fail(baseFailure(artifact, read.failure));
}

export function strictBase(
	artifact: LockfileArtifact,
	read: BaseRead,
): Result.Result<string, ForgeError> {
	return Result.isSuccess(read)
		? Result.succeed(read.success)
		: Result.fail(baseFailure(artifact, read.failure));
}

export function lastRender(
	artifact: LockfileArtifact | undefined,
): string | undefined {
	if (artifact === undefined) return undefined;
	if (artifact.base === undefined) return artifact.hash;
	return artifact.base.origin === "adopted" ? undefined : artifact.base.hash;
}

export function totalBase(
	read: BaseRead | undefined,
	fallback: string,
): string {
	return read !== undefined && Result.isSuccess(read) ? read.success : fallback;
}
