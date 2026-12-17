import { Effect } from "effect";
import { addonBytes, checkedFile } from "../addon-files";
import { filePatch } from "../diff";
import { ForgeError } from "../errors";
import { trackedFiles } from "../git";
import { BYTE_ORDER_MARK } from "../merge/json-document";
import type { Decision } from "./decision";
import type { Decisions, Transaction } from "./transaction";

type Omission = {
	readonly path: string;
	readonly reason:
		| "environment file"
		| "private state"
		| "binary file"
		| "possible credentials"
		| "unsafe path"
		| "unreadable file";
};

export interface PreviewDiff {
	readonly patch: string;
	readonly omitted: ReadonlyArray<Omission>;
	readonly kept: ReadonlyArray<string>;
}

const credentialName =
	/(?:password|passwd|passphrase|[_-](?:pass|key)|pwd|dsn|secret|token|api[-_]?key|private[-_]?key|access[-_]?key|authorization|credentials?|_auth|database_url|connection[-_]?string)(?:[-_][\w-]+)?/;

const credentialPatterns = [
	new RegExp(credentialName.source + /["'`\]]*\s*[:=]/.source, "i"),
	new RegExp(
		/<[\w.:-]*/.source + credentialName.source + /(?=[\s/>])/.source,
		"i",
	),
	/\beyJ[\w-]+\.[\w-]+\.[\w-]+|hooks\.slack\.com\/services\//,
	/\bbearer\s+[\w+/.-]+|\bBasic\s+[\w+/=]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|:\/\/[^/\s@]+@/i,
	/\b(?:gh[pousr]_|glpat-|github_pat_|whsec_|rk_live_|re_|npm_|AIza|sk[-_](?:live_|test_)?|AKIA|xox[baprs]-)[\w-]{12,}/,
];

function pathReason(path: string): Omission["reason"] | undefined {
	if (
		/[\\\p{Cc}]/u.test(path) ||
		path.split("/").some((part) => !part || part === "." || part === "..")
	)
		return "unsafe path";

	if (/(^|\/)(?:\.env|\.dev\.vars|\.npmrc)/i.test(path))
		return "environment file";

	if (/(^|\/)(?:[._]netrc|\.pgpass|\.git-credentials)(?:$|[./-])/i.test(path))
		return "possible credentials";

	if (/(^|\/)(\.forge|\.git|forge\.json)($|\/)/i.test(path))
		return "private state";
}

function contentReason(content: string): Omission["reason"] | undefined {
	if (/[^\P{Cc}\t\n\r]|\uFFFD/u.test(content)) return "binary file";

	const assignments = content
		.replace(/^[ \t]*[\w-]+:\s*\$\{\{\s*secrets\.[\w-]+\s*\}\}[ \t]*$/gm, "")
		.replace(
			/\bcredentials:\s*(?:true|false|"include"|'include')(?=,|\s*$)/gm,
			"",
		);

	if (credentialPatterns.some((pattern) => pattern.test(assignments)))
		return "possible credentials";
}

const fileChange = Effect.fn("Apply.fileChange")(function* (
	root: string,
	path: string,
	decision: Decision | undefined,
) {
	const observed = decision?.observed;
	if (observed?._tag === "Unread")
		return { reason: "unreadable file" } satisfies Pick<Omission, "reason">;

	if (observed?._tag === "Absent")
		return {
			before: undefined,
			after: decision?._tag === "Write" ? decision.content : undefined,
			executable: false,
		};

	const source = yield* checkedFile(root, path, "state").pipe(
		Effect.orElseSucceed(() => undefined),
	);

	if (!source)
		return { reason: "unsafe path" } satisfies Pick<Omission, "reason">;

	const executable = (source.info.mode & 0o111) !== 0;
	if (!observed) {
		const bytes = yield* addonBytes(root, path, "state").pipe(
			Effect.orElseSucceed(() => undefined),
		);

		if (!bytes)
			return { reason: "unreadable file" } satisfies Pick<Omission, "reason">;

		const content = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
		return { before: content, after: content, executable };
	}

	const prefix = observed.file.bom ? BYTE_ORDER_MARK : "";
	const before = prefix + observed.file.content;
	const after =
		decision?._tag === "Write"
			? prefix + decision.content
			: decision?._tag === "Remove"
				? undefined
				: before;

	return { before, after, executable };
});

export const previewDiff = Effect.fn("Apply.previewDiff")(function* (
	root: string,
	transaction: Transaction,
	decided: Decisions,
) {
	const { relocate, moves } = transaction;
	const files = new Map<string, Decision | undefined>();
	const kept = new Set<string>();
	for (const decision of decided.decisions) {
		const { path } = decision;
		if (decision._tag === "Keep" || decision._tag === "Release") {
			const to = relocate(path);
			if (
				decision._tag === "Release" ||
				decision.notices?.length ||
				(decision.observed._tag !== "Absent" && decided.customized.has(to))
			)
				kept.add(to);

			if (path === to) continue;
		}

		files.set(path, decision);
	}

	if (moves.length) {
		const paths = yield* trackedFiles(root).pipe(
			Effect.mapError(
				() =>
					new ForgeError({
						message:
							"We couldn't list the files Git tracks in the moved folders.",
					}),
			),
		);

		for (const path of paths)
			if (path !== relocate(path) && !files.has(path))
				files.set(path, undefined);
	}

	const parts: string[] = [];
	const omitted: Omission[] = [];
	for (const [path, decision] of files) {
		const to = relocate(path);
		const blocked = pathReason(path) ?? pathReason(to);
		if (blocked) {
			omitted.push({ path, reason: blocked });
			continue;
		}

		const change = yield* fileChange(root, path, decision);
		const reason =
			"reason" in change
				? change.reason
				: (contentReason(change.before ?? "") ??
					contentReason(change.after ?? ""));

		if (reason) {
			omitted.push({ path, reason });
			continue;
		}

		const { before, after, executable } = change;
		if (path === to) parts.push(filePatch(path, before, after, executable));
		else
			parts.push(
				filePatch(path, before, undefined, executable),
				filePatch(to, undefined, after, executable),
			);
	}

	return {
		patch: parts.join(""),
		omitted,
		kept: [...kept].sort(),
	} satisfies PreviewDiff;
});
