import { log } from "@clack/prompts";
import type {
	AddonDetails,
	ApplyChanges,
	ApplyRefused,
	PreviewDiff,
} from "@ryuugg/core";
import { resolutionFlag } from "./commands/resolution";
import {
	activeRun,
	type Conflict,
	type Ending,
	type Refusal,
	type RunContext,
} from "./run";

export type ResultCommand =
	"init" | "create" | "add" | "remove" | "update" | "detach";

export interface ResultEnvelope extends Partial<PreviewDiff> {
	readonly addon?: AddonDetails;
	readonly detached?: readonly string[];
	readonly forgeResultVersion: 1;
	readonly command: ResultCommand;
	readonly status: "done" | "preview" | "refused" | "error";
	readonly written: ReadonlyArray<string>;
	readonly removed: ReadonlyArray<string>;
	readonly moved: ReadonlyArray<{ readonly from: string; readonly to: string }>;
	readonly conflicts: ReadonlyArray<Conflict>;
	readonly refusals: ReadonlyArray<Refusal>;
	readonly next: string | null;
	readonly message: string | null;
}

export function recordEnding(ending: Ending) {
	activeRun().report.ending ??= ending;
}

export function exitWithError(sentence: string): never {
	recordEnding({ status: "error", message: sentence });
	process.exit(1);
}

export function fail(sentence: string): never {
	log.error(sentence);
	return exitWithError(sentence);
}

export function succeed(sentence: string, next?: string) {
	log.success(sentence);

	const { report } = activeRun();
	report.message = sentence;
	report.next = next;
}

export function remark(sentence: string, level: "info" | "warn" = "info") {
	log[level](sentence);
	activeRun().report.message = sentence;
}

export function suggestNext(command: string | undefined) {
	if (command !== undefined) activeRun().report.next = command;
}

export function warnFailed(sentence: string) {
	log.warn(sentence);
	activeRun().report.softFailure ??= sentence;
}

export function recordChanges(changes: ApplyChanges) {
	const { report } = activeRun();
	for (const path of changes.written) report.written.add(path);
	for (const path of changes.removed) report.removed.add(path);
	report.moved.push(...changes.moved);
}

export function conflictsOf(
	error: ApplyRefused,
	hideValues = false,
): ReadonlyArray<Conflict> {
	return (error.preflight.conflicts ?? []).map((conflict) => {
		const separator = conflict.label.indexOf(" -> ");
		return {
			path:
				separator === -1 ? conflict.label : conflict.label.slice(0, separator),
			key: separator === -1 ? "" : conflict.label.slice(separator + 4),
			base: hideValues ? null : (conflict.base ?? null),
			user: hideValues ? null : (conflict.user ?? null),
			forge: hideValues ? null : (conflict.forge ?? null),
		};
	});
}

export function refusalsOf(error: ApplyRefused): ReadonlyArray<Refusal> {
	return (error.preflight.refusals ?? []).map((refusal) => ({
		path: refusal.path,
		reason: refusal.reason,
		resolvedBy: refusal.resolvedBy.map(resolutionFlag),
	}));
}

export function resultEnvelope(
	command: ResultCommand,
	run: RunContext,
	exitCode: number,
): ResultEnvelope {
	const { report } = run;
	const { ending } = report;
	const changes =
		ending?.status === "preview"
			? ending.changes
			: {
					written: [...report.written].sort(),
					removed: [...report.removed].sort(),
					moved: report.moved,
				};

	const status =
		ending?.status ??
		(exitCode !== 0 ? "error" : run.mode === "apply" ? "done" : "preview");

	return {
		forgeResultVersion: 1,
		...(report.detached ? { detached: report.detached } : {}),
		...(report.addon ? { addon: report.addon } : {}),
		command,
		status,
		...(ending?.status === "preview" ? ending.changes.diff : {}),
		written: changes.written,
		removed: changes.removed,
		moved: changes.moved.map(({ from, to }) => ({ from, to })),
		conflicts: ending?.status === "refused" ? ending.conflicts : [],
		refusals: ending?.status === "refused" ? ending.refusals : [],
		next:
			ending?.status === "preview"
				? ending.next
				: ending === undefined
					? (report.next ?? null)
					: null,
		message: ending?.message ?? report.softFailure ?? report.message ?? null,
	};
}
