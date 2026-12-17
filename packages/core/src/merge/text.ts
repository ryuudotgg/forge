import { basename } from "node:path";
import type { FileUpdate } from "../authoring";
import { threeWayMergeLines } from "./lines";

export interface TextMergeCandidate {
	readonly generated?: boolean;
	readonly path: string;
	readonly update?: FileUpdate;
}

export function textMergeEligible(file: TextMergeCandidate): boolean {
	return (
		file.generated !== true &&
		file.update === undefined &&
		basename(file.path) !== ".env"
	);
}

export type TextMergeResult =
	| {
			readonly kind: "merged";
			readonly content: string;
			readonly combined: boolean;
	  }
	| { readonly kind: "overlap" };

const toLf = (content: string) => content.replaceAll("\r\n", "\n");

const usesCrlf = (content: string) =>
	content.includes("\r\n") && !/(^|[^\r])\n/.test(content);

const endsWithNewline = (content: string) => content.endsWith("\n");

const lineCount = (content: string) => content.split("\n").length;

const MAX_MERGE_LINES = 20_000;

const MAX_MERGE_CELLS = 4_000_000;
export function threeWayMergeText(
	base: string,
	current: string,
	incoming: string,
): TextMergeResult {
	const crlf = usesCrlf(current);
	const normalize = (content: string) => (crlf ? toLf(content) : content);
	const lfBase = normalize(base);
	const lfCurrent = normalize(current);
	const lfIncoming = normalize(incoming);
	if (lfBase === lfIncoming || lfCurrent === lfIncoming)
		return { kind: "merged", content: current, combined: false };

	const restore = (content: string) =>
		crlf ? content.replaceAll("\n", "\r\n") : content;

	if (lfBase === lfCurrent)
		return { kind: "merged", content: restore(lfIncoming), combined: false };

	if (
		lfCurrent.includes("\uFFFD") ||
		Math.max(lineCount(lfBase), lineCount(lfCurrent), lineCount(lfIncoming)) >
			MAX_MERGE_LINES ||
		lineCount(lfBase) * Math.max(lineCount(lfCurrent), lineCount(lfIncoming)) >
			MAX_MERGE_CELLS
	)
		return { kind: "overlap" };

	const result = threeWayMergeLines(lfBase, lfCurrent, lfIncoming);
	if (result.conflicts.length > 0) {
		if (
			(lfBase.endsWith("\n\n") && lfBase === `${lfIncoming}\n`) ||
			(lfIncoming.endsWith("\n\n") && lfIncoming === `${lfBase}\n`)
		)
			return { kind: "merged", content: current, combined: false };

		return { kind: "overlap" };
	}

	const finalNewline =
		endsWithNewline(lfCurrent) === endsWithNewline(lfBase)
			? endsWithNewline(lfIncoming)
			: endsWithNewline(lfCurrent);

	const body = result.merged.slice(0, -1);
	const merged = finalNewline ? `${body}\n` : body;
	return {
		kind: "merged",
		content: restore(merged),
		combined: merged !== lfCurrent && merged !== lfIncoming,
	};
}
