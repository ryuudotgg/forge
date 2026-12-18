import type {
	ApplyOptions,
	ApplyRefused,
	ConflictResolution,
	ResolutionPolicy,
} from "@ryuugg/core";
import { listAnd, listOr } from "../utils/list";

const resolutionFlags: Readonly<Record<ConflictResolution, string>> = {
	user: "--keep-user",
	forge: "--accept-forge",
};

const resolutionOrder: ReadonlyArray<ConflictResolution> = ["user", "forge"];

export type ResolutionArguments = [] | [ApplyOptions];

export function resolutionArguments(
	values: Readonly<Record<string, string | boolean | string[] | undefined>>,
): ResolutionArguments {
	let resolutionPolicy: ResolutionPolicy = "refuse";
	if (values["keep-user"] === true) resolutionPolicy = "user";
	if (values["accept-forge"] === true) resolutionPolicy = "forge";

	return resolutionPolicy === "refuse" ? [] : [{ resolutionPolicy }];
}

export function updateSelection(
	values: Readonly<Record<string, string | boolean | string[] | undefined>>,
) {
	const only = Array.isArray(values.only) ? new Set(values.only) : undefined;
	return { only, args: [...(only ?? [])].flatMap((id) => ["--only", id]) };
}

export function updateResolutionArguments(
	values: Readonly<Record<string, string | boolean | string[] | undefined>>,
): ApplyOptions {
	const [options] = resolutionArguments(values);
	return options ?? { resolutionPolicy: "user-files" };
}

export function commandWithResolution(
	command: ReadonlyArray<string>,
	policy: ResolutionPolicy | undefined,
): ReadonlyArray<string> {
	return policy === "user" || policy === "forge"
		? [...command, resolutionFlags[policy]]
		: command;
}

export function withResolutionCommand(options: ApplyOptions): ApplyOptions {
	return options.command === undefined
		? options
		: {
				...options,
				command: commandWithResolution(
					options.command,
					options.resolutionPolicy,
				),
			};
}

export function isResolvable(error: ApplyRefused): boolean {
	const { preflight } = error;
	return (
		preflight.hasConflicts ||
		preflight.hasManagedRefusals ||
		preflight.hasUnmanagedRefusals
	);
}

export function refusalWithGuidance(
	error: ApplyRefused,
	message = error.message,
): string {
	if (!isResolvable(error)) return message;

	const refusals = error.preflight.refusals ?? [];
	const items = [...refusals, ...(error.preflight.conflicts ?? [])];
	const overall = resolutionOrder.filter((resolution) =>
		items.every((item) => item.resolvedBy.includes(resolution)),
	);

	const stuck = [
		...new Set(
			refusals
				.filter((refusal) => refusal.resolvedBy.length === 0)
				.map((refusal) => refusal.path),
		),
	];

	const remaining = items.filter((item) => item.resolvedBy.length > 0);
	const rest = resolutionOrder.filter((resolution) =>
		remaining.every((item) => item.resolvedBy.includes(resolution)),
	);

	const suggested =
		stuck.length > 0 ? (remaining.length > 0 ? rest : []) : overall;

	const onlyRemovals =
		(error.preflight.conflicts ?? []).length === 0 &&
		refusals.length > 0 &&
		refusals.every((refusal) => refusal.operation === "removal");

	const removed =
		new Set(refusals.map((refusal) => refusal.path)).size === 1 ? "it" : "them";

	const keepClause = onlyRemovals
		? `${resolutionFlags.user} to keep ${removed}`
		: `${resolutionFlags.user} to keep your version wherever you and Forge disagree`;

	const acceptClause = onlyRemovals
		? `${resolutionFlags.forge} to let Forge delete ${removed}`
		: `${resolutionFlags.forge} to take Forge's version and overwrite yours`;

	const outside = error.preflight.outsideRemoval ?? [];
	const guidance: string[] = [];
	if (outside.length > 0)
		guidance.push(
			`${listAnd.format(outside)} ${outside.length === 1 ? "sits" : "sit"} outside the app you're removing, so ${resolutionFlags.forge} leaves ${outside.length === 1 ? "it" : "them"} alone.`,
		);

	if (stuck.length > 0 || overall.length === 0) {
		const paths =
			stuck.length > 0
				? stuck
				: [...new Set(refusals.map((refusal) => refusal.path))];

		const rerun =
			suggested.length > 0
				? `, then run again with ${listOr.format(suggested.map((resolution) => resolutionFlags[resolution]))}.`
				: ".";

		const missingSources = refusals
			.filter((refusal) => refusal.reason === "move-source-missing")
			.map((refusal) => refusal.path);

		if (missingSources.length > 0)
			guidance.push(
				`Restore the expected modules at ${listAnd.format(missingSources)} before retrying.`,
			);

		const occupiedPaths = paths.filter(
			(path) => !missingSources.includes(path),
		);

		if (occupiedPaths.length > 0)
			guidance.push(
				`Neither flag resolves ${listAnd.format(occupiedPaths)}, so move ${occupiedPaths.length === 1 ? "it" : "them"} out of the way first${rerun}`,
			);
	} else if (overall.length === 2)
		guidance.push(`Run again with ${keepClause}, or ${acceptClause}.`);
	else if (overall.includes("user"))
		guidance.push(`Run again with ${keepClause}.`);
	else guidance.push(`Run again with ${acceptClause}.`);

	if (
		suggested.includes("user") &&
		refusals.some(
			(refusal) =>
				refusal.reason === "unmanaged-file-exists" &&
				refusal.operation === "write" &&
				refusal.resolvedBy.includes("user"),
		)
	)
		guidance.push(
			`With ${resolutionFlags.user}, Forge keeps the files you already had and manages them from then on.`,
		);

	if (
		suggested.includes("forge") &&
		!onlyRemovals &&
		refusals.some((refusal) => refusal.operation === "removal")
	)
		guidance.push(
			`With ${resolutionFlags.forge}, Forge also deletes files it no longer needs, including ones you edited or made yourself.`,
		);

	return `${message}\n${guidance.join("\n")}`;
}

export function resolutionFlag(resolution: ConflictResolution): string {
	return resolutionFlags[resolution];
}
