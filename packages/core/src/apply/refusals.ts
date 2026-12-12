import type { ApplyConflict, ApplyRefusal } from "../apply";
import { type ApplyRefusalReason, ApplyRefused } from "../errors";
import { resolutions } from "./policy";

export interface PreflightClassification {
	readonly conflicts: ReadonlyArray<ApplyConflict>;
	readonly hasConflicts: boolean;
	readonly hasManagedRemovals: boolean;
	readonly hasManagedRefusals: boolean;
	readonly hasUnmanagedRefusals: boolean;
	readonly hasUnmanagedRemovals: boolean;
	readonly refusals: ReadonlyArray<ApplyRefusal>;
	readonly outsideRemoval?: ReadonlyArray<string>;
}

function isManagedReason(reason: ApplyRefusalReason): boolean {
	return (
		reason === "managed-file-modified" ||
		reason === "managed-file-unreadable" ||
		reason === "managed-base-damaged"
	);
}

export function classifyPreflight(
	refusals: ReadonlyArray<ApplyRefusal>,
	conflicts: ReadonlyArray<ApplyConflict>,
): PreflightClassification {
	return {
		refusals,
		conflicts,
		hasConflicts: conflicts.length > 0,
		hasManagedRemovals: refusals.some(
			(refusal) =>
				isManagedReason(refusal.reason) && refusal.operation === "removal",
		),
		hasManagedRefusals: refusals.some((refusal) =>
			isManagedReason(refusal.reason),
		),
		hasUnmanagedRefusals: refusals.some(
			(refusal) => refusal.reason === "unmanaged-file-exists",
		),
		hasUnmanagedRemovals: refusals.some(
			(refusal) =>
				refusal.reason === "unmanaged-file-exists" &&
				refusal.operation === "removal",
		),
	};
}

export function describeConflictValue(value: unknown): string {
	if (value === undefined) return "missing";

	const serialized = JSON.stringify(value);
	if (serialized === undefined) return String(value);

	return serialized.length <= 120
		? serialized
		: `${serialized.slice(0, 117)}...`;
}

function conflictMessage(conflicts: ReadonlyArray<ApplyConflict>): string {
	const lines = conflicts.map(
		(conflict) =>
			`${conflict.label}: base was ${describeConflictValue(conflict.base)}, user has ${describeConflictValue(conflict.user)}, and forge wants ${describeConflictValue(conflict.forge)}.`,
	);

	return `Semantic merge conflicts were found:\n${lines.join("\n")}\nResolve each conflict, then run Forge again.`;
}

const sentences: Readonly<
	Record<ApplyRefusalReason, (path: string) => string>
> = {
	"move-source-missing": (path) =>
		`${path} is missing or no longer holds the module Forge planned to move.`,
	"move-destination-exists": (path) =>
		`${path} already exists. Choose an unoccupied destination.`,
	"managed-base-damaged": (path) =>
		`${path}'s stored base under .forge/bases is missing or no longer matches its hash.`,
	"managed-file-unreadable": (path) => `${path} could not be read as JSON.`,
	"managed-file-modified": (path) =>
		`${path} was modified after Forge last managed it.`,
	"unmanaged-file-exists": (path) =>
		`${path} already exists and is not managed by Forge.`,
};

export function preflightMessage(
	refusals: ReadonlyArray<ApplyRefusal>,
	conflicts: ReadonlyArray<ApplyConflict>,
): string {
	const sections: string[] = [];
	if (refusals.length > 0)
		sections.push(
			`Forge cannot safely update these files:\n${refusals
				.map((refusal) => sentences[refusal.reason](refusal.path))
				.join("\n")}`,
		);

	if (conflicts.length > 0) sections.push(conflictMessage(conflicts));

	return sections.join("\n");
}

export function refused(refusal: ApplyRefusal): ApplyRefused {
	return new ApplyRefused({
		path: refusal.path,
		message: preflightMessage([refusal], []),
		preflight: classifyPreflight([refusal], []),
	});
}

export function editedFileRefusal(
	path: string,
	reason: "managed-file-modified" | "managed-file-unreadable",
): ApplyRefused {
	return refused({
		reason,
		operation: "write",
		path,
		resolvedBy: resolutions,
	});
}
