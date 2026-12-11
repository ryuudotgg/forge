import { rmdir } from "node:fs/promises";
import {
	basename,
	dirname,
	isAbsolute,
	join,
	relative,
	resolve,
	sep,
} from "node:path";
import { Context, Effect, FileSystem, Layer, Result, Schema } from "effect";
import type { FileUpdate, PlannedStarterGroup } from "./authoring";
import { CliVersion } from "./cli-version";
import { ModuleIdSchema } from "./config";
import { unifiedDiff } from "./diff";
import {
	ApplyError,
	type ApplyRefusalReason,
	commandLabel,
	StateError,
} from "./errors";
import { formatJson } from "./format/json";
import { hashContentHex } from "./hash";
import { envResidue, threeWayMergeEnv } from "./merge/env";
import { formatJsonPath, jsonResidue, threeWayMergeJson } from "./merge/json";
import {
	BYTE_ORDER_MARK,
	editJsonDocument,
	type JsonDocument,
	jsonDialect,
	parseJsonDocument,
} from "./merge/json-document";
import {
	appendMissingLines,
	sectionResidue,
	threeWayMergeSections,
} from "./merge/lines";
import { threeWayMergeText } from "./merge/text";
import type { MergeConflictResolution } from "./merge/types";
import {
	dependencyVersionPath,
	pnpmCatalogPath,
	type VersionPaths,
} from "./merge/version";
import { threeWayMergeYaml } from "./merge/yaml";
import {
	artifactFilePath,
	artifactModuleId,
	type DirectoryMove,
	previousLockfileAtNextRoots,
	relocatePath,
	rootChanges,
	sourcePath,
} from "./relocation";
import { sortDependencyBlocks } from "./sort/package-json";
import { buildArtifactIndex, State } from "./state";
import type {
	ArtifactBase,
	FileMergeKind,
	Lockfile,
	LockfileArtifact,
	Manifest,
	Publication,
	StateBundle,
	SurfaceMergeKind,
} from "./state-format";
import {
	artifactDescriptorValid,
	artifactMatchesId,
	encodeLockfile,
	encodeManifest,
	encodeStateBundle,
	fittedArtifact,
} from "./state-format";

function versionPathsFor(path: string): VersionPaths | undefined {
	const name = basename(path);
	if (name === "pnpm-workspace.yaml") return pnpmCatalogPath;
	if (name === "package.json") return dependencyVersionPath;

	return undefined;
}

export interface PlannedWrite {
	readonly artifactId?: string;
	readonly content: string;
	readonly path: string;
	readonly update?: FileUpdate;
	readonly group?: PlannedStarterGroup;
}

export interface ApplyPlan {
	readonly directoryMoves?: ReadonlyArray<DirectoryMove>;
	readonly baseContents?: Readonly<Record<string, string>>;
	readonly generatedRemovals?: ReadonlyArray<string>;
	readonly lockfile: Lockfile;
	readonly manifest: Manifest;
	readonly removalRootRelocations?: Readonly<Record<string, string>>;
	readonly removals: ReadonlyArray<string>;
	readonly removedRoots?: ReadonlyArray<string>;
	readonly writes: ReadonlyArray<PlannedWrite>;
}

export interface ApplyChanges {
	readonly written: ReadonlyArray<string>;
	readonly removed: ReadonlyArray<string>;
	readonly moved: ReadonlyArray<PlannedMove>;
}

export interface ApplyResult extends ApplyChanges {
	readonly released: ReadonlyArray<StarterRelease>;
	readonly retained: ReadonlyArray<string>;
	readonly declined: ReadonlyArray<DeclinedChange>;
	readonly dropped: ReadonlyArray<DroppedEdit>;
	readonly mergedByLine: ReadonlyArray<string>;
}

export interface PlannedMove {
	readonly from: string;
	readonly to: string;
}

export interface ApplyPreview extends ApplyChanges {
	readonly result: ApplyResult;
}

interface RunIdentity {
	readonly command: ReadonlyArray<string> | undefined;
	readonly target: string;
}

export interface StarterRelease {
	readonly paths: ReadonlyArray<string>;
	readonly heldBy: ReadonlyArray<string>;
}

export interface DroppedEdit {
	readonly path: string;
	readonly lines: string;
}

export interface DeclinedChange {
	readonly path: string;
	readonly diff: string;
	readonly added: number;
	readonly removed: number;
	readonly diffPath: string | undefined;
}

export type ResolutionPolicy =
	| "accept-forge"
	| "keep-user"
	| "keep-user-files"
	| "refuse";

export type ResolutionFlag = Extract<
	ResolutionPolicy,
	"accept-forge" | "keep-user"
>;

export type ConflictResolution = "forge" | "user";

export type ApplyResolution =
	| { readonly resolution: ConflictResolution }
	| {
			readonly expected: {
				readonly forge: unknown;
				readonly user: unknown;
			};
			readonly resolution: ConflictResolution;
	  };

export interface DepartingAddons {
	readonly definitionIds: ReadonlyArray<string>;
	readonly committedPaths: ReadonlyArray<string>;
}

export interface ApplyOptions {
	readonly command?: ReadonlyArray<string>;
	readonly followUp?: string;
	readonly conflictResolutions?: Readonly<Record<string, ApplyResolution>>;
	readonly departing?: DepartingAddons;
	readonly resolutionPolicy?: ResolutionPolicy;
}

export interface FormatApplyErrorOptions {
	readonly includeResolutionGuidance?: boolean;
}

export interface ApplyConflict {
	readonly base: unknown;
	readonly forge: unknown;
	readonly label: string;
	readonly resolvedBy: ReadonlyArray<ResolutionFlag>;
	readonly user: unknown;
}

export interface ApplyRefusal {
	readonly reason: ApplyRefusalReason;
	readonly operation: "removal" | "write";
	readonly path: string;
	readonly resolvedBy: ReadonlyArray<ResolutionFlag>;
}

interface PreflightClassification {
	readonly conflicts: ReadonlyArray<ApplyConflict>;
	readonly hasConflicts: boolean;
	readonly hasManagedRemovals: boolean;
	readonly hasManagedRefusals: boolean;
	readonly hasUnmanagedRefusals: boolean;
	readonly hasUnmanagedRemovals: boolean;
	readonly refusals: ReadonlyArray<ApplyRefusal>;
	readonly outsideRemoval?: ReadonlyArray<string>;
}

type ApplyReasons<Reason extends ApplyError["reason"]> = ReadonlyArray<Reason>;

interface PreflightPhaseResult {
	readonly bases: Map<string, string>;
	readonly committedLockfile: Lockfile;
	readonly committedManifest: Manifest;
	readonly policyReadHashes: Map<string, string>;
	readonly previousStateBundle: StateBundle;
	readonly removals: Array<string>;
	readonly writes: Array<PlannedWrite>;
}

interface PreflightPhaseContract {
	// Error union is raise-site-derived, not compiler-bound.
	readonly error: PreflightPhaseError;
	readonly applyReasons: ApplyReasons<
		| "path-escapes-project-root"
		| "content-hash-failed"
		| "file-read-failed"
		| "move-source-missing"
		| "move-destination-exists"
		| "json-parse-failed"
		| "managed-file-modified"
		| "managed-file-unreadable"
		| "managed-base-read-failed"
		| "resolution-label-unknown"
		| "unmanaged-file-exists"
		| "preflight-failed"
		| "managed-base-forbidden"
		| "artifact-id-mismatch"
		| "managed-base-content-missing"
		| "managed-base-hash-mismatch"
	>;
	readonly result: PreflightPhaseResult;
}

type PreflightPhaseError = ApplyError | StateError;

function classifyPreflight(
	refusals: ReadonlyArray<ApplyRefusal>,
	conflicts: ReadonlyArray<ApplyConflict>,
): PreflightClassification {
	return {
		refusals,
		conflicts,
		hasConflicts: conflicts.length > 0,
		hasManagedRemovals: refusals.some(
			(refusal) =>
				(isEditedFileReason(refusal.reason) ||
					refusal.reason === "managed-base-damaged") &&
				refusal.operation === "removal",
		),
		hasManagedRefusals: refusals.some(
			(refusal) =>
				isEditedFileReason(refusal.reason) ||
				refusal.reason === "managed-base-damaged",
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

interface ResolvedWrite {
	readonly plannedFile: PlannedWrite;
	readonly file: PlannedWrite;
	readonly exists: boolean;
	readonly current:
		| { readonly content: string; readonly hash: string }
		| undefined;
	readonly nextHash: string;
	readonly previousArtifact: LockfileArtifact | undefined;
	readonly managedArtifact: LockfileArtifact | undefined;
	readonly nextArtifact: LockfileArtifact | undefined;
	readonly starter:
		| {
				readonly artifactId: string;
				readonly groupKey: string;
				readonly nextArtifact: LockfileArtifact;
		  }
		| undefined;
}

interface StarterGroupState {
	readonly grouped: boolean;
	readonly paths: Array<string>;
	readonly heldBy: Array<string>;
	released: boolean;
}

function lastRender(
	artifact: LockfileArtifact | undefined,
): string | undefined {
	if (artifact === undefined) return undefined;
	if (artifact.base === undefined) return artifact.hash;
	return artifact.base.origin === "adopted" ? undefined : artifact.base.hash;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function conflictValuesEqual(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (Array.isArray(left) && Array.isArray(right)) {
		if (left.length !== right.length) return false;
		return left.every((value, index) =>
			conflictValuesEqual(value, right[index]),
		);
	}

	if (!isRecord(left) || !isRecord(right)) return false;

	const leftKeys = Object.keys(left);
	const rightKeys = Object.keys(right);
	if (leftKeys.length !== rightKeys.length) return false;

	return leftKeys.every(
		(key) =>
			Object.hasOwn(right, key) && conflictValuesEqual(left[key], right[key]),
	);
}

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

function isJsonObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUserOwnedEnv(relativePath: string): boolean {
	return basename(relativePath) === ".env";
}

export function appendsToUnmanagedFile(relativePath: string): boolean {
	return basename(relativePath) === ".gitattributes";
}

function valueAtPath(
	value: Record<string, unknown>,
	path: ReadonlyArray<string>,
): unknown {
	let current: unknown = value;
	for (const segment of path) {
		if (!isJsonObject(current) || !Object.hasOwn(current, segment))
			return undefined;

		current = current[segment];
	}

	return current;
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

function isEditedFileReason(
	reason: ApplyError["reason"],
): reason is "managed-file-modified" | "managed-file-unreadable" {
	return (
		reason === "managed-file-modified" || reason === "managed-file-unreadable"
	);
}

function refusalSentence(refusal: ApplyRefusal): string {
	if (refusal.reason === "move-source-missing")
		return `${refusal.path} is missing or no longer holds the module Forge planned to move.`;

	if (refusal.reason === "move-destination-exists")
		return `${refusal.path} already exists. Choose an unoccupied destination.`;

	if (refusal.reason === "managed-base-damaged")
		return `${refusal.path}'s stored base under .forge/bases is missing or no longer matches its hash.`;

	if (refusal.reason === "managed-file-unreadable")
		return `${refusal.path} could not be read as JSON.`;

	return refusal.reason === "managed-file-modified"
		? `${refusal.path} was modified after Forge last managed it.`
		: `${refusal.path} already exists and is not managed by Forge.`;
}

function preflightMessage(
	refusals: ReadonlyArray<ApplyRefusal>,
	conflicts: ReadonlyArray<ApplyConflict>,
): string {
	const sections: string[] = [];
	if (refusals.length > 0)
		sections.push(
			`Forge cannot safely update these files:\n${refusals
				.map(refusalSentence)
				.join("\n")}`,
		);

	if (conflicts.length > 0) sections.push(conflictMessage(conflicts));

	return sections.join("\n");
}

const listAnd = new Intl.ListFormat("en", { type: "conjunction" });
const listOr = new Intl.ListFormat("en", { type: "disjunction" });
const resolutionFlags: ReadonlyArray<ResolutionFlag> = [
	"keep-user",
	"accept-forge",
];

function explainRefusal(error: ApplyError) {
	let report: string;
	let classification = error.preflight;
	if (
		isEditedFileReason(error.reason) ||
		error.reason === "managed-base-damaged" ||
		error.reason === "move-source-missing" ||
		error.reason === "move-destination-exists" ||
		error.reason === "unmanaged-file-exists"
	) {
		const operation =
			classification?.hasManagedRemovals === true ||
			classification?.hasUnmanagedRemovals === true
				? "removal"
				: "write";

		const refusal: ApplyRefusal = classification?.refusals?.find(
			(candidate) =>
				candidate.reason === error.reason && candidate.path === error.path,
		) ?? {
			reason: error.reason,
			operation,
			path: error.path,
			resolvedBy: error.reason.startsWith("move-")
				? []
				: operation === "removal"
					? ["accept-forge"]
					: resolutionFlags,
		};

		classification =
			classification === undefined
				? classifyPreflight([refusal], [])
				: { ...classification, refusals: classification.refusals ?? [refusal] };

		report = preflightMessage([refusal], []);
	} else report = error.message;

	return {
		report,
		classification:
			classification !== undefined &&
			(classification.hasConflicts ||
				classification.hasManagedRefusals ||
				classification.hasUnmanagedRefusals)
				? classification
				: undefined,
	};
}

export function isResolvableApplyError(error: ApplyError): boolean {
	return explainRefusal(error).classification !== undefined;
}

export function formatApplyError(
	error: ApplyError,
	options: FormatApplyErrorOptions = {},
): string {
	const { report, classification } = explainRefusal(error);
	if (classification === undefined) return report;
	if (options.includeResolutionGuidance === false) return report;

	const refusals = classification.refusals ?? [];
	const items = [...refusals, ...(classification.conflicts ?? [])];
	const overall = resolutionFlags.filter((flag) =>
		items.every((item) => item.resolvedBy.includes(flag)),
	);

	const stuck = [
		...new Set(
			refusals
				.filter((refusal) => refusal.resolvedBy.length === 0)
				.map((refusal) => refusal.path),
		),
	];

	const remaining = items.filter((item) => item.resolvedBy.length > 0);
	const rest = resolutionFlags.filter((flag) =>
		remaining.every((item) => item.resolvedBy.includes(flag)),
	);

	const suggested =
		stuck.length > 0 ? (remaining.length > 0 ? rest : []) : overall;

	const onlyRemovals =
		(classification.conflicts ?? []).length === 0 &&
		refusals.length > 0 &&
		refusals.every((refusal) => refusal.operation === "removal");

	const removed =
		new Set(refusals.map((refusal) => refusal.path)).size === 1 ? "it" : "them";

	const keepClause = onlyRemovals
		? `--keep-user to keep ${removed}`
		: "--keep-user to keep your version wherever you and Forge disagree";

	const acceptClause = onlyRemovals
		? `--accept-forge to let Forge delete ${removed}`
		: "--accept-forge to take Forge's version and overwrite yours";

	const outside = classification.outsideRemoval ?? [];
	const guidance: string[] = [];
	if (outside.length > 0)
		guidance.push(
			`${listAnd.format(outside)} ${outside.length === 1 ? "sits" : "sit"} outside the app you're removing, so --accept-forge leaves ${outside.length === 1 ? "it" : "them"} alone.`,
		);

	if (stuck.length > 0 || overall.length === 0) {
		const paths =
			stuck.length > 0
				? stuck
				: [...new Set(refusals.map((refusal) => refusal.path))];

		const rerun =
			suggested.length > 0
				? `, then run again with ${listOr.format(suggested.map((flag) => `--${flag}`))}.`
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
	else if (overall.includes("keep-user"))
		guidance.push(`Run again with ${keepClause}.`);
	else guidance.push(`Run again with ${acceptClause}.`);

	if (
		suggested.includes("keep-user") &&
		refusals.some(
			(refusal) =>
				refusal.reason === "unmanaged-file-exists" &&
				refusal.operation === "write" &&
				refusal.resolvedBy.includes("keep-user"),
		)
	)
		guidance.push(
			"With --keep-user, Forge keeps the files you already had and manages them from then on.",
		);

	if (
		suggested.includes("accept-forge") &&
		!onlyRemovals &&
		refusals.some((refusal) => refusal.operation === "removal")
	)
		guidance.push(
			"With --accept-forge, Forge also deletes files it no longer needs, including ones you edited or made yourself.",
		);

	return `${report}\n${guidance.join("\n")}`;
}

function renderMergedJson(
	path: string,
	document: JsonDocument,
	value: Record<string, unknown>,
): string {
	const packageJson = basename(path) === "package.json";
	return editJsonDocument(
		document,
		packageJson ? sortDependencyBlocks(value) : value,
		!packageJson,
	);
}

function publishedChanges(publication: Publication): ApplyChanges {
	return {
		written: publication.writes.map((write) => write.path).sort(),
		removed: publication.removals.map((removal) => removal.path).sort(),
		moved: publication.moves.map(({ from, to }) => ({ from, to })),
	};
}

function reportResult(
	report: Publication["report"],
	reportsSaved: boolean,
	changes: ApplyChanges,
): ApplyResult {
	return {
		written: changes.written,
		removed: changes.removed,
		moved: changes.moved,
		released: report.released,
		retained: report.retained,
		dropped: report.dropped,
		mergedByLine: report.mergedByLine,
		declined: report.declined.map((change) => ({
			...change,
			diffPath: reportsSaved ? change.diffPath : undefined,
		})),
	};
}

export function commandWithResolution(
	command: ReadonlyArray<string>,
	policy: ResolutionPolicy | undefined,
): ReadonlyArray<string> {
	return policy === "keep-user" || policy === "accept-forge"
		? [...command, `--${policy}`]
		: command;
}

function sameCommand(
	recorded: ReadonlyArray<string> | undefined,
	running: ReadonlyArray<string> | undefined,
) {
	return (
		recorded !== undefined &&
		running !== undefined &&
		recorded.length === running.length &&
		recorded.every((token, index) => token === running[index])
	);
}

const makeApply = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const cliVersion = yield* CliVersion;

	const ensureContained = Effect.fn("Apply.ensureContained")(function* (
		projectRoot: string,
		relativePath: string,
	) {
		const rootPath = resolve(projectRoot);
		const fullPath = resolve(rootPath, relativePath);
		if (
			isAbsolute(relativePath) ||
			(fullPath !== rootPath && !fullPath.startsWith(`${rootPath}${sep}`))
		)
			return yield* new ApplyError({
				path: relativePath,
				reason: "path-escapes-project-root",
			});

		const realRoot = yield* fs
			.realPath(rootPath)
			.pipe(Effect.orElseSucceed(() => null));

		if (realRoot === null) return fullPath;

		let ancestor = fullPath;
		while (ancestor !== rootPath) {
			const realAncestor = yield* fs
				.realPath(ancestor)
				.pipe(Effect.orElseSucceed(() => null));

			if (realAncestor !== null) {
				if (
					realAncestor === realRoot ||
					realAncestor.startsWith(`${realRoot}${sep}`)
				)
					return fullPath;

				return yield* new ApplyError({
					path: relativePath,
					reason: "path-escapes-project-root",
				});
			}

			ancestor = dirname(ancestor);
		}

		return fullPath;
	});

	const hashContent = Effect.fn("Apply.hashContent")(function* (
		content: string,
	) {
		return yield* hashContentHex(
			content,
			(cause) =>
				new ApplyError({
					path: "content",
					reason: "content-hash-failed",
					cause,
				}),
		);
	});

	const readFile = Effect.fn("Apply.readFile")(function* (
		path: string,
		label: string,
	) {
		return yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new ApplyError({
						path: label,
						reason: "file-read-failed",
						cause,
					}),
			),
		);
	});

	const readText = Effect.fn("Apply.readText")(function* (
		path: string,
		label: string,
	) {
		const bytes = yield* fs.readFile(path).pipe(
			Effect.mapError(
				(cause) =>
					new ApplyError({
						path: label,
						reason: "file-read-failed",
						cause,
					}),
			),
		);

		return {
			bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
			content: new TextDecoder().decode(bytes),
		};
	});

	const pathExists = Effect.fn("Apply.pathExists")(function* (
		path: string,
		label: string,
	) {
		return yield* fs.exists(path).pipe(
			Effect.mapError(
				(cause) =>
					new ApplyError({
						path: label,
						reason: "file-read-failed",
						cause,
					}),
			),
		);
	});

	const parseJson = Effect.fn("Apply.parseJson")(function* (
		content: string,
		path: string,
		reason:
			| "managed-file-unreadable"
			| "json-parse-failed" = "json-parse-failed",
	) {
		const document = parseJsonDocument(content, jsonDialect(path));
		if (document === undefined) return yield* new ApplyError({ path, reason });
		return document;
	});

	const readStoredBase = Effect.fn("Apply.readStoredBase")(function* (
		projectRoot: string,
		artifact: LockfileArtifact,
		base: ArtifactBase,
	) {
		return yield* State.readBase(projectRoot, base.hash).pipe(
			Effect.mapError(
				(cause) =>
					new ApplyError({
						path: artifact.path,
						reason: "managed-base-read-failed",
						cause,
					}),
			),
		);
	});

	const readBase = Effect.fn("Apply.readBase")(function* (
		projectRoot: string,
		artifact: LockfileArtifact,
		base: ArtifactBase,
	) {
		return yield* State.readBase(projectRoot, base.hash).pipe(
			Effect.catchIf(
				(cause) =>
					cause.reason === "base-read-failed" ||
					cause.reason === "base-hash-mismatch",
				() => Effect.void,
			),
			Effect.mapError(
				(cause) =>
					new ApplyError({
						path: artifact.path,
						reason: "managed-base-read-failed",
						cause,
					}),
			),
		);
	});

	const mergeSurface = Effect.fn("Apply.mergeSurface")(function* (
		kind: SurfaceMergeKind | FileMergeKind,
		path: string,
		base: string,
		current: string,
		incoming: string,
		resolution?: MergeConflictResolution,
		resolveConflict?: (label: string) => MergeConflictResolution | undefined,
		syntheticBase = false,
	) {
		if (kind === "yaml") {
			for (const { document, content } of [
				{ document: "base", content: base },
				{ document: "incoming", content: incoming },
			])
				if (threeWayMergeYaml(content, content, content) === undefined)
					return yield* new ApplyError({
						path,
						reason: "preflight-failed",
						detail: `Managed YAML Parse Failed: ${path} (${document})`,
					});

			const merged = threeWayMergeYaml(base, current, incoming, {
				resolution,
				resolveConflict,
				syntheticBase,
				versionPaths: versionPathsFor(path),
			});

			if (merged === undefined)
				return yield* new ApplyError({ path, reason: "managed-file-modified" });

			return merged;
		}

		if (kind === "env")
			return threeWayMergeEnv(
				base,
				current,
				incoming,
				resolution,
				resolveConflict,
			);

		if (kind === "lines")
			return threeWayMergeSections(
				base,
				current,
				incoming,
				resolution,
				resolveConflict,
			);

		const baseJson = (yield* parseJson(base, path)).value;
		const currentDocument = yield* parseJson(
			current,
			path,
			"managed-file-unreadable",
		);

		const currentJson = currentDocument.value;
		const incomingJson = (yield* parseJson(incoming, path)).value;
		const result = threeWayMergeJson(baseJson, currentJson, incomingJson, {
			resolution,
			preserveDependencyRemovals: basename(path) === "package.json",
			versionPaths: versionPathsFor(path),
			resolveConflict: (conflict) =>
				resolveConflict?.(formatJsonPath(conflict)),
		});

		return {
			merged: renderMergedJson(path, currentDocument, result.merged),
			conflicts: result.conflicts,
			json: { base: baseJson, current: currentJson, incoming: incomingJson },
		};
	});

	const surfaceResidue = Effect.fn("Apply.surfaceResidue")(function* (
		kind: SurfaceMergeKind,
		path: string,
		base: string,
		current: string,
	) {
		if (kind === "env") return envResidue(base, current);
		if (kind === "lines") return sectionResidue(base, current);

		const baseJson = (yield* parseJson(base, path)).value;
		const currentDocument = yield* parseJson(
			current,
			path,
			"managed-file-unreadable",
		);

		const residue = jsonResidue(baseJson, currentDocument.value);
		if (Object.keys(residue).length === 0 && currentDocument.comments === 0)
			return "";

		const rendered = renderMergedJson(path, currentDocument, residue);
		const kept = parseJsonDocument(rendered, currentDocument.dialect);
		if ((kept?.comments ?? 0) < currentDocument.comments)
			return yield* new ApplyError({ path, reason: "managed-file-modified" });

		return rendered;
	});

	const currentHash = Effect.fn("Apply.currentHash")(function* (
		projectRoot: string,
		path: string,
	) {
		const fullPath = yield* ensureContained(projectRoot, path);
		if (!(yield* pathExists(fullPath, path))) return undefined;

		const { content } = yield* readText(fullPath, path);
		return yield* hashContent(content);
	});

	const holdsModule = (path: string, moduleId: string) =>
		Effect.gen(function* () {
			const info = yield* fs.stat(path);
			if (info.type !== "Directory") return false;

			const raw = yield* fs.readFileString(resolve(path, "forge.json"));
			const marker = yield* Schema.decodeEffect(
				Schema.fromJsonString(Schema.Struct({ id: ModuleIdSchema })),
			)(raw);

			return marker.id === moduleId;
		}).pipe(Effect.orElseSucceed(() => false));

	const publish = Effect.fn("Apply.publish")(function* (
		projectRoot: string,
		publication: Publication,
		command: ReadonlyArray<string> | undefined,
		resuming: boolean,
	) {
		const changed = (path: string) =>
			new ApplyError({
				path,
				reason: "resume-file-changed",
				detail:
					command === undefined
						? "the last Forge command"
						: commandLabel(command),
			});

		const staged = (path: string) =>
			ensureContained(projectRoot, path).pipe(
				Effect.flatMap((fullPath) =>
					pathExists(fullPath, path).pipe(
						Effect.map((exists) => (exists ? fullPath : undefined)),
					),
				),
			);

		for (const move of publication.moves) {
			const from = yield* ensureContained(projectRoot, move.from);
			const to = yield* ensureContained(projectRoot, move.to);
			const moved =
				!(yield* pathExists(from, move.from)) &&
				(yield* pathExists(to, move.to));

			if (
				moved &&
				resuming &&
				move.moduleId !== undefined &&
				!(yield* holdsModule(to, move.moduleId))
			)
				return yield* changed(move.to);

			if (moved) continue;

			if (
				resuming &&
				((yield* pathExists(to, move.to)) ||
					(move.moduleId !== undefined &&
						!(yield* holdsModule(from, move.moduleId))))
			)
				return yield* changed(move.from);

			yield* fs.makeDirectory(dirname(to), { recursive: true }).pipe(
				Effect.andThen(fs.rename(from, to)),
				Effect.mapError(
					(cause) =>
						new ApplyError({
							path: move.from,
							reason: "directory-move-failed",
							cause,
						}),
				),
			);
		}

		const replacements = new Map(
			publication.writes.map((write) => [write.path, write.after]),
		);

		for (const removal of publication.removals) {
			const current = yield* currentHash(projectRoot, removal.path);
			if (current === undefined) continue;
			if (current === replacements.get(removal.path)) continue;
			if (current !== removal.hash) return yield* changed(removal.path);

			yield* fs.remove(yield* ensureContained(projectRoot, removal.path)).pipe(
				Effect.mapError(
					(cause) =>
						new ApplyError({
							path: removal.path,
							reason: "file-remove-failed",
							cause,
						}),
				),
			);
		}

		const removed = new Set(
			publication.removals.map((removal) => removal.path),
		);

		for (const write of publication.writes) {
			const current = yield* currentHash(projectRoot, write.path);
			const source = yield* staged(write.staged);
			if (source === undefined) {
				if (current !== write.after) return yield* changed(write.path);
				continue;
			}

			if (
				resuming &&
				(yield* currentHash(projectRoot, write.staged)) !== write.after
			)
				return yield* changed(write.staged);

			if (
				current !== write.before &&
				current !== write.after &&
				!(current === undefined && removed.has(write.path))
			)
				return yield* changed(write.path);

			const fullPath = yield* ensureContained(projectRoot, write.path);
			yield* fs.makeDirectory(dirname(fullPath), { recursive: true }).pipe(
				Effect.mapError(
					(cause) =>
						new ApplyError({
							path: write.path,
							reason: "directory-write-failed",
							cause,
						}),
				),
			);

			yield* fs.rename(source, fullPath).pipe(
				Effect.mapError(
					(cause) =>
						new ApplyError({
							path: write.path,
							reason: "atomic-file-write-failed",
							cause,
						}),
				),
			);
		}

		const basesDirectory = yield* ensureContained(projectRoot, ".forge/bases");
		yield* fs.makeDirectory(basesDirectory, { recursive: true }).pipe(
			Effect.mapError(
				(cause) =>
					new ApplyError({
						path: ".forge/bases",
						reason: "base-directory-failed",
						cause,
					}),
			),
		);

		for (const base of publication.bases) {
			const source = yield* staged(base.staged);
			const baseRelative = `.forge/bases/${base.hash}`;
			if (
				source !== undefined &&
				resuming &&
				(yield* currentHash(projectRoot, base.staged)) !== base.hash
			)
				return yield* changed(base.staged);

			if (source === undefined) {
				const stored = yield* Effect.result(
					currentHash(projectRoot, baseRelative),
				);

				if (Result.isSuccess(stored) && stored.success === base.hash) continue;
				return yield* changed(baseRelative);
			}

			const destination = yield* ensureContained(projectRoot, baseRelative);
			const stored = yield* Effect.result(
				currentHash(projectRoot, baseRelative),
			);

			if (Result.isSuccess(stored) && stored.success === base.hash) continue;

			yield* fs.rename(source, destination).pipe(
				Effect.mapError(
					(cause) =>
						new ApplyError({
							path: baseRelative,
							reason: "atomic-base-write-failed",
							cause,
						}),
				),
			);
		}

		for (const [stagedPath, expected, path, reason] of [
			[
				publication.manifest,
				publication.manifestHash,
				".forge/manifest.json",
				"atomic-manifest-write-failed",
			],
			[
				publication.lockfile,
				publication.lockfileHash,
				".forge/lock.json",
				"atomic-lockfile-write-failed",
			],
		] satisfies ReadonlyArray<
			readonly [
				string,
				string,
				string,
				"atomic-manifest-write-failed" | "atomic-lockfile-write-failed",
			]
		>) {
			const source = yield* staged(stagedPath);
			if (source === undefined) {
				if ((yield* currentHash(projectRoot, path)) !== expected)
					return yield* changed(path);

				continue;
			}

			if (
				resuming &&
				(yield* currentHash(projectRoot, stagedPath)) !== expected
			)
				return yield* changed(stagedPath);

			yield* fs
				.rename(source, yield* ensureContained(projectRoot, path))
				.pipe(
					Effect.mapError((cause) => new ApplyError({ path, reason, cause })),
				);
		}

		const declinedDirectory = yield* ensureContained(
			projectRoot,
			".forge/declined",
		);

		const stagedDeclined =
			publication.declined === undefined
				? undefined
				: yield* staged(publication.declined);

		const reportsSaved =
			publication.declined !== undefined && stagedDeclined === undefined
				? yield* pathExists(declinedDirectory, ".forge/declined")
				: yield* fs
						.remove(declinedDirectory, { recursive: true, force: true })
						.pipe(
							Effect.andThen(
								stagedDeclined === undefined
									? Effect.void
									: fs.rename(stagedDeclined, declinedDirectory),
							),
							Effect.as(true),
							Effect.orElseSucceed(() => false),
						);

		yield* pruneEmptyParents(
			projectRoot,
			publication.removals.map((removal) => removal.path),
		);

		yield* fs
			.remove(yield* ensureContained(projectRoot, ".forge/state.json"))
			.pipe(
				Effect.mapError(
					(cause) =>
						new ApplyError({
							path: ".forge/state.json",
							reason: "atomic-state-publish-failed",
							cause,
						}),
				),
			);

		return reportsSaved;
	});

	const finishPublication = Effect.fn("Apply.finishPublication")(function* (
		projectRoot: string,
		publication: Publication,
		lockfile: Lockfile,
	) {
		yield* State.garbageCollectBases(projectRoot, lockfile).pipe(
			Effect.catchTag("StateError", () => Effect.void),
		);

		yield* fs
			.remove(yield* ensureContained(projectRoot, publication.staging), {
				recursive: true,
			})
			.pipe(Effect.ignore);
	});

	const pruneEmptyParents = Effect.fn("Apply.pruneEmptyParents")(function* (
		projectRoot: string,
		paths: ReadonlyArray<string>,
	) {
		const rootPath = resolve(projectRoot);
		const realRoot = yield* fs
			.realPath(rootPath)
			.pipe(Effect.orElseSucceed(() => null));

		for (const path of realRoot === null ? [] : paths) {
			let directory = dirname(resolve(projectRoot, path));
			while (
				directory !== rootPath &&
				directory.startsWith(`${rootPath}${sep}`)
			) {
				const realDirectory = yield* fs
					.realPath(directory)
					.pipe(Effect.orElseSucceed(() => null));

				if (
					realDirectory === null ||
					!realDirectory.startsWith(`${realRoot}${sep}`)
				)
					break;

				const removed = yield* Effect.tryPromise(() => rmdir(directory)).pipe(
					Effect.as(true),
					Effect.orElseSucceed(() => false),
				);

				if (!removed) break;

				directory = dirname(directory);
			}
		}
	});

	const rollForward = Effect.fn("Apply.rollForward")(function* (
		projectRoot: string,
		publication: Publication,
		command: ReadonlyArray<string> | undefined,
	) {
		const stagingRoot = yield* ensureContained(projectRoot, ".forge");
		const staging = yield* ensureContained(projectRoot, publication.staging);
		if (
			dirname(staging) !== stagingRoot ||
			!basename(staging).startsWith(".staging-")
		)
			return yield* new StateError({
				filePath: join(projectRoot, ".forge/state.json"),
				reason: "command-interrupted",
			});

		const reportsSaved = yield* Effect.uninterruptible(
			publish(projectRoot, publication, command, true).pipe(
				Effect.tap(() =>
					State.readLockfile(projectRoot).pipe(
						Effect.flatMap((lockfile) =>
							finishPublication(projectRoot, publication, lockfile),
						),
					),
				),
			),
		);

		yield* State.clearStaging(projectRoot);
		return reportResult(
			publication.report,
			reportsSaved,
			publishedChanges(publication),
		);
	});

	const recoverInterruptedRun = Effect.fn("Apply.recoverInterruptedRun")(
		function* (
			projectRoot: string,
			command: ReadonlyArray<string> | undefined,
			target: string,
		) {
			const journal = yield* State.readStateBundle(projectRoot);
			if (journal === undefined) {
				yield* State.clearStaging(projectRoot);
				return undefined;
			}

			const publication = journal.publication;
			if (
				publication === undefined ||
				!sameCommand(journal.command, command) ||
				(journal.target !== undefined && journal.target !== target)
			)
				return yield* new StateError({
					filePath: join(projectRoot, ".forge/state.json"),
					reason: "command-interrupted",
					...(journal.command === undefined || publication === undefined
						? {}
						: { interruptedCommand: journal.command }),
				});

			return yield* rollForward(projectRoot, publication, command);
		},
	);

	const resume = Effect.fn("Apply.resume")(function* (
		projectRoot: string,
		command: ReadonlyArray<string>,
	) {
		const journal = yield* State.readStateBundle(projectRoot);
		if (
			journal?.publication === undefined ||
			!sameCommand(journal.command, command)
		)
			return undefined;

		return {
			result: yield* rollForward(projectRoot, journal.publication, command),
			followUp: journal.publication.followUp,
		};
	});

	const identifyRun = Effect.fn("Apply.identifyRun")(function* (
		plan: ApplyPlan,
		options: ApplyOptions,
	) {
		const requestedPolicy = options.resolutionPolicy ?? "refuse";
		const target = yield* hashContent(
			JSON.stringify({
				config: encodeManifest(plan.manifest).config,
				installs: plan.manifest.installs,
			}),
		);

		const command =
			options.command === undefined
				? undefined
				: commandWithResolution(options.command, requestedPolicy);

		return { command, target } satisfies RunIdentity;
	});

	const preflight = Effect.fn("Apply.preflight")(function* (
		projectRoot: string,
		plan: ApplyPlan,
		options: ApplyOptions,
		{ command, target }: RunIdentity,
	) {
		const requestedPolicy = options.resolutionPolicy ?? "refuse";
		const wholeFilePolicy =
			requestedPolicy === "keep-user-files" ? "keep-user" : requestedPolicy;

		const installed = new Set(
			plan.manifest.installs.map((install) => install.definitionId),
		);

		const departing = new Set(
			(options.departing?.definitionIds ?? []).filter(
				(id) => !installed.has(id),
			),
		);

		const committedPaths = new Set(options.departing?.committedPaths ?? []);

		const removedRoots = plan.removedRoots ?? [];
		const isInRemovedRoot = (path: string) =>
			removedRoots.some((root) => path === root || path.startsWith(`${root}/`));

		const policyFor = (
			path: string,
			policy = wholeFilePolicy,
		): ResolutionPolicy =>
			policy === "accept-forge" &&
			plan.removedRoots !== undefined &&
			!isInRemovedRoot(path)
				? "refuse"
				: policy;

		const resolvedByFor = (
			path: string,
			keepUser: boolean,
		): ReadonlyArray<ResolutionFlag> =>
			resolutionFlags.filter((flag) =>
				flag === "keep-user" ? keepUser : policyFor(path, flag) === flag,
			);

		const mergeResolutionFor = (path: string) => {
			const policy = policyFor(path);
			return policy === "refuse"
				? undefined
				: policy === "keep-user"
					? "user"
					: "forge";
		};

		const conflictResolutionFor = (path: string) =>
			requestedPolicy === "keep-user-files"
				? undefined
				: mergeResolutionFor(path);

		const requestedResolutions = new Map(
			Object.entries(options.conflictResolutions ?? {}),
		);

		const consumedResolutionLabels = new Set<string>();
		const resolutionFor = (
			path: string,
			label = path,
			conflict?: ApplyConflict,
		) => {
			const request = requestedResolutions.get(label);
			if (request === undefined)
				return label === path
					? mergeResolutionFor(path)
					: conflictResolutionFor(path);

			consumedResolutionLabels.add(label);

			if (
				conflict !== undefined &&
				"expected" in request &&
				(!conflictValuesEqual(request.expected.user, conflict.user) ||
					!conflictValuesEqual(request.expected.forge, conflict.forge))
			)
				return undefined;

			return request.resolution;
		};

		const previousLockfile = yield* State.readLockfile(projectRoot);
		const previousManifest = yield* State.readManifestOrDefault(projectRoot);
		yield* State.refuseOlderCli(projectRoot, previousManifest);

		const changes = rootChanges(
			previousManifest.modules,
			plan.manifest.modules,
		);

		const previousArtifactIndex = buildArtifactIndex(
			previousLockfileAtNextRoots(
				previousLockfile,
				previousManifest.modules,
				plan.manifest.modules,
			),
		);

		const previousBaseHashes = new Set(
			Object.values(previousLockfile.artifacts).flatMap((artifact) =>
				artifact.base === undefined ? [] : [artifact.base.hash],
			),
		);

		const previousArtifacts = previousArtifactIndex.byPath;
		const previousArtifactsById = previousArtifactIndex.byId;

		const committedArtifacts: Record<string, LockfileArtifact> =
			Object.fromEntries(
				Object.entries(plan.lockfile.artifacts).map(([id, artifact]) => [
					id,
					{ ...artifact },
				]),
			);

		const writesToApply: PreflightPhaseContract["result"]["writes"] = [];
		const byteOrderMarked = new Set<string>();
		const observed = new Map<string, string>();
		const readCurrent = Effect.fn("Apply.readCurrent")(function* (
			fullPath: string,
			path: string,
		) {
			const { bom, content } = yield* readText(fullPath, path);
			if (bom) byteOrderMarked.add(path);
			observed.set(path, content);
			return content;
		});

		const removalsToApply: PreflightPhaseContract["result"]["removals"] = [];

		const retained: Array<string> = [];
		const released: Array<StarterRelease> = [];
		const declined: DeclinedChange[] = [];
		const dropped: DroppedEdit[] = [];
		const mergedByLine: Array<string> = [];

		const recordDeclined = (path: string, before: string, after: string) => {
			path = relocatePath(path, pendingChanges);
			const diff = unifiedDiff(path, before, after);
			if (diff === "") return;

			const body = diff.split("\n").slice(2);
			declined.push({
				path,
				diff,
				added: body.filter((line) => line.startsWith("+")).length,
				removed: body.filter((line) => line.startsWith("-")).length,
				diffPath: `.forge/declined/${path}.diff`,
			});
		};

		const preservedBaseContents = new Map<string, string>();

		const conflicts: ApplyConflict[] = [];
		const refusals: ApplyRefusal[] = [];
		const pending: DirectoryMove[] = [];
		const pendingChanges = new Map<
			string,
			{ readonly from: string; readonly to: string }
		>();

		const occupied = (path: string) =>
			fs.readDirectory(dirname(path)).pipe(
				Effect.map((entries) => entries.includes(basename(path))),
				Effect.catchTag("PlatformError", (cause) =>
					cause.reason._tag === "NotFound"
						? Effect.succeed(false)
						: Effect.fail(
								new ApplyError({ path, reason: "file-read-failed", cause }),
							),
				),
			);

		for (const move of plan.directoryMoves ?? []) {
			const change = changes.get(move.moduleId);
			if (change?.from !== move.from || change.to !== move.to)
				return yield* Effect.die(
					new Error(`Directory Move Mismatch: ${move.from}`),
				);

			const from = yield* ensureContained(projectRoot, move.from);
			const to = yield* ensureContained(projectRoot, move.to);
			const sourceExists = yield* occupied(from);
			const destinationExists = yield* occupied(to);
			if (
				!sourceExists &&
				destinationExists &&
				(yield* holdsModule(to, move.moduleId))
			)
				continue;

			if (destinationExists) {
				refusals.push({
					path: move.to,
					reason: "move-destination-exists",
					operation: "write",
					resolvedBy: [],
				});

				continue;
			}

			if (!sourceExists || !(yield* holdsModule(from, move.moduleId))) {
				refusals.push({
					path: move.from,
					reason: "move-source-missing",
					operation: "write",
					resolvedBy: [],
				});

				continue;
			}

			pending.push(move);
			pendingChanges.set(move.moduleId, move);
		}

		if (refusals.length > 0)
			return yield* new ApplyError({
				path: "directories",
				reason: "preflight-failed",
				detail: preflightMessage(refusals, []),
				preflight: {
					refusals,
					hasConflicts: false,
					hasManagedRefusals: false,
					hasUnmanagedRefusals: true,
					hasManagedRemovals: false,
					hasUnmanagedRemovals: false,
				},
			});

		const generatedRemovals = new Set(plan.generatedRemovals ?? []);

		for (const path of [
			...plan.writes.map((write) => write.path),
			...plan.removals,
		]) {
			const move = pending.find(
				(move) => path === move.from || path.startsWith(`${move.from}/`),
			);

			if (move !== undefined)
				return yield* Effect.die(
					new Error(`Directory Move Source Reused: ${move.from}`),
				);
		}

		const removalRootRelocations = Object.entries(
			plan.removalRootRelocations ?? {},
		).sort(([leftRoot], [rightRoot]) => rightRoot.length - leftRoot.length);

		for (const plannedPath of plan.removals) {
			const relocation = removalRootRelocations.find(([previousRoot]) =>
				plannedPath.startsWith(`${previousRoot}/`),
			);

			const relativePath = sourcePath(
				relocation === undefined
					? plannedPath
					: `${relocation[1]}${plannedPath.slice(relocation[0].length)}`,
				pending,
			);

			const fullPath = yield* ensureContained(projectRoot, relativePath);
			if (isUserOwnedEnv(relativePath)) continue;
			if (!(yield* pathExists(fullPath, relativePath))) continue;

			const inRemovedRoot = isInRemovedRoot(relativePath);
			const indexedArtifact = previousArtifacts.get(plannedPath);

			const previousArtifact =
				indexedArtifact === undefined
					? undefined
					: { ...indexedArtifact, path: relativePath };

			if (previousArtifact === undefined) {
				if (policyFor(relativePath) === "accept-forge") {
					removalsToApply.push(relativePath);
					continue;
				}

				if (policyFor(relativePath) === "keep-user") {
					retained.push(relocatePath(relativePath, pendingChanges));
					continue;
				}

				refusals.push({
					path: relativePath,
					reason: "unmanaged-file-exists",
					operation: "removal",
					resolvedBy: resolvedByFor(relativePath, true),
				});

				continue;
			}

			if (
				previousArtifact.owner === "user" ||
				(previousArtifact.update === "starter" &&
					(yield* hashContent(yield* readFile(fullPath, relativePath))) !==
						lastRender(previousArtifact))
			) {
				retained.push(relocatePath(relativePath, pendingChanges));
				continue;
			}

			if (
				departing.size > 0 &&
				committedPaths.has(relativePath) &&
				previousArtifact.definitionIds.length > 0 &&
				previousArtifact.definitionIds.every((id) => departing.has(id))
			) {
				const currentContent = yield* readCurrent(fullPath, relativePath);
				const currentHash = yield* hashContent(currentContent);
				const baseDescriptor = previousArtifact.base;
				const rendered =
					baseDescriptor === undefined
						? previousArtifact.hash
						: baseDescriptor.origin === "adopted"
							? undefined
							: baseDescriptor.hash;

				const unedited = currentHash === rendered;

				resolutionFor(relativePath);
				removalsToApply.push(relativePath);
				if (unedited) continue;

				let lines = currentContent;
				if (
					baseDescriptor !== undefined &&
					baseDescriptor.origin !== "adopted" &&
					(baseDescriptor.mergeKind === "json" ||
						baseDescriptor.mergeKind === "env" ||
						baseDescriptor.mergeKind === "lines")
				) {
					const base = yield* readBase(
						projectRoot,
						previousArtifact,
						baseDescriptor,
					);

					if (base !== undefined) {
						const residue = yield* Effect.result(
							surfaceResidue(
								baseDescriptor.mergeKind,
								relativePath,
								base,
								currentContent,
							),
						);

						if (Result.isSuccess(residue) && residue.success !== "")
							lines = residue.success;
					}
				}

				dropped.push({
					path: relocatePath(relativePath, pendingChanges),
					lines,
				});

				continue;
			}

			if (
				inRemovedRoot &&
				(previousArtifact.generated === true ||
					generatedRemovals.has(plannedPath))
			) {
				removalsToApply.push(relativePath);
				continue;
			}

			if (
				basename(relativePath) === "forge.json" &&
				removedRoots.includes(dirname(relativePath))
			) {
				removalsToApply.push(relativePath);
				continue;
			}

			const currentContent = yield* readCurrent(fullPath, relativePath);
			const currentHash = yield* hashContent(currentContent);

			const fileResolution = resolutionFor(relativePath);
			if (previousArtifact.base?.origin === "adopted") {
				if (fileResolution === "forge") removalsToApply.push(relativePath);
				else if (inRemovedRoot)
					retained.push(relocatePath(relativePath, pendingChanges));
				else
					refusals.push({
						path: relativePath,
						reason: "managed-file-modified",
						operation: "removal",
						resolvedBy: resolvedByFor(relativePath, false),
					});

				continue;
			}

			const renderedBase = previousArtifact.base;
			if (
				(currentHash === previousArtifact.hash &&
					(renderedBase === undefined || renderedBase.hash === currentHash)) ||
				(renderedBase !== undefined &&
					(renderedBase.mergeKind === "text" ||
						(renderedBase.mergeKind === "opaque" &&
							renderedBase.origin !== "adopted")) &&
					renderedBase.hash === currentHash)
			) {
				removalsToApply.push(relativePath);
				continue;
			}

			if (fileResolution === "forge") {
				removalsToApply.push(relativePath);
				continue;
			}

			if (inRemovedRoot) {
				retained.push(relocatePath(relativePath, pendingChanges));
				continue;
			}

			const baseDescriptor = previousArtifact.base;
			if (
				baseDescriptor === undefined ||
				baseDescriptor.mergeKind === "opaque" ||
				baseDescriptor.mergeKind === "yaml" ||
				baseDescriptor.mergeKind === "text"
			) {
				refusals.push({
					path: relativePath,
					reason: "managed-file-modified",
					operation: "removal",
					resolvedBy: resolvedByFor(relativePath, false),
				});

				continue;
			}

			const base = yield* readBase(
				projectRoot,
				previousArtifact,
				baseDescriptor,
			);

			if (base === undefined) {
				if (fileResolution === "user")
					retained.push(relocatePath(relativePath, pendingChanges));
				else
					refusals.push({
						reason: "managed-base-damaged",
						operation: "removal",
						path: relativePath,
						resolvedBy: resolvedByFor(relativePath, true),
					});

				continue;
			}

			const residueResult = yield* Effect.result(
				surfaceResidue(
					baseDescriptor.mergeKind,
					relativePath,
					base,
					currentContent,
				),
			);

			if (Result.isFailure(residueResult)) {
				const { reason } = residueResult.failure;
				if (!isEditedFileReason(reason)) return yield* residueResult.failure;

				refusals.push({
					path: relativePath,
					reason,
					operation: "removal",
					resolvedBy: resolvedByFor(relativePath, false),
				});

				continue;
			}

			const residue = residueResult.success;
			if (residue === "") removalsToApply.push(relativePath);
			else
				writesToApply.push({
					content: residue,
					path: relativePath,
				});
		}

		const policyReadHashes: PreflightPhaseContract["result"]["policyReadHashes"] =
			new Map();

		const resolvedWrites: Array<ResolvedWrite> = [];
		for (const plannedFile of plan.writes) {
			const file: PlannedWrite = {
				...plannedFile,
				path: sourcePath(plannedFile.path, pending),
			};

			const fullPath = yield* ensureContained(projectRoot, file.path);
			const exists = yield* pathExists(fullPath, file.path);
			const current =
				!exists || isUserOwnedEnv(file.path)
					? undefined
					: yield* Effect.gen(function* () {
							const content = yield* readCurrent(fullPath, file.path);
							return { content, hash: yield* hashContent(content) };
						});

			const indexedArtifact = previousArtifacts.get(plannedFile.path);
			const artifactPath = artifactFilePath(file.artifactId ?? "");
			const moduleId = artifactModuleId(file.artifactId ?? "");
			const moduleRoot =
				moduleId === undefined
					? undefined
					: plan.manifest.modules[moduleId]?.root;

			const mismatchedPath =
				moduleRoot !== undefined &&
				artifactPath?.startsWith(`${moduleRoot}/`) === true &&
				artifactPath !== plannedFile.path;

			const previousArtifact =
				mismatchedPath || indexedArtifact === undefined
					? undefined
					: { ...indexedArtifact, path: file.path };

			const artifactById =
				mismatchedPath || file.artifactId === undefined
					? undefined
					: previousArtifactsById.get(file.artifactId);

			const nextArtifact =
				file.artifactId === undefined
					? undefined
					: committedArtifacts[file.artifactId];

			const managedArtifact =
				previousArtifact ??
				(artifactById === undefined
					? undefined
					: { ...artifactById, path: file.path });

			const nextHash = yield* hashContent(file.content);

			resolvedWrites.push({
				plannedFile,
				file,
				exists,
				current,
				nextHash,
				previousArtifact,
				managedArtifact,
				nextArtifact,
				starter:
					file.update !== "starter" ||
					file.artifactId === undefined ||
					nextArtifact === undefined
						? undefined
						: {
								artifactId: file.artifactId,
								groupKey: file.group?.key ?? file.artifactId,
								nextArtifact,
							},
			});
		}

		const starterGroups = new Map<string, StarterGroupState>();
		for (const write of resolvedWrites) {
			if (write.starter === undefined || write.current === undefined) continue;

			const group = starterGroups.get(write.starter.groupKey) ?? {
				grouped: write.file.group !== undefined,
				paths: [],
				heldBy: [],
				released: false,
			};

			const path = relocatePath(write.file.path, pendingChanges);
			group.paths.push(path);
			if (
				write.managedArtifact?.owner === "user" ||
				(write.current.hash !== write.nextHash &&
					write.current.hash !== lastRender(write.managedArtifact))
			)
				group.heldBy.push(path);

			starterGroups.set(write.starter.groupKey, group);
		}

		const heldGroup = (write: ResolvedWrite) => {
			if (write.starter === undefined) return undefined;
			const group = starterGroups.get(write.starter.groupKey);
			return group !== undefined && group.heldBy.length > 0 ? group : undefined;
		};

		for (const write of resolvedWrites) {
			const {
				plannedFile,
				file,
				nextHash,
				previousArtifact,
				managedArtifact,
				nextArtifact,
				starter,
			} = write;

			const held = heldGroup(write);
			if (!write.exists) {
				if (starter === undefined || held === undefined) {
					writesToApply.push(file);
					continue;
				}

				if (managedArtifact !== undefined) {
					committedArtifacts[starter.artifactId] = {
						...starter.nextArtifact,
						hash: lastRender(managedArtifact) ?? nextHash,
						owner: "user",
					};

					continue;
				}

				if (file.group?.companion === true) {
					delete committedArtifacts[starter.artifactId];
					continue;
				}

				writesToApply.push(file);
				committedArtifacts[starter.artifactId] = {
					...starter.nextArtifact,
					owner: "user",
				};

				continue;
			}

			if (write.current === undefined) continue;

			const { content: currentContent, hash: currentHash } = write.current;
			const filePolicy = policyFor(file.path);
			const fileResolution = resolutionFor(file.path);

			if (
				managedArtifact?.owner === "user" &&
				file.artifactId !== undefined &&
				nextArtifact !== undefined
			) {
				committedArtifacts[file.artifactId] = {
					...nextArtifact,
					hash: managedArtifact.hash,
					owner: "user",
				};

				continue;
			}

			if (file.update === "write-once") {
				if (file.artifactId === undefined) continue;

				if (managedArtifact === undefined) {
					delete committedArtifacts[file.artifactId];
					continue;
				}

				const preserved: LockfileArtifact = {
					...(nextArtifact?.generated === true ? { generated: true } : {}),
					...(managedArtifact.base === undefined
						? {}
						: { base: managedArtifact.base }),
					definitionIds: managedArtifact.definitionIds,
					hash: managedArtifact.hash,
					kind: nextArtifact?.kind ?? managedArtifact.kind,
					path: plannedFile.path,
				};

				committedArtifacts[file.artifactId] = fittedArtifact(preserved);

				if (managedArtifact.base !== undefined)
					preservedBaseContents.set(
						file.artifactId,
						yield* readStoredBase(
							projectRoot,
							managedArtifact,
							managedArtifact.base,
						),
					);

				continue;
			}

			if (starter !== undefined) {
				if (held === undefined) {
					if (currentHash !== nextHash) writesToApply.push(file);
					continue;
				}

				committedArtifacts[starter.artifactId] = {
					...starter.nextArtifact,
					hash: lastRender(managedArtifact) ?? nextHash,
					owner: "user",
				};

				held.released = true;

				continue;
			}

			const markerModuleId = artifactModuleId(file.artifactId ?? "");
			const markerRoot =
				markerModuleId === undefined
					? undefined
					: plan.manifest.modules[markerModuleId]?.root;

			const isModuleMarker =
				markerRoot !== undefined &&
				artifactFilePath(file.artifactId ?? "") === `${markerRoot}/forge.json`;

			const previousBase = managedArtifact?.base;
			const nextBase = nextArtifact?.base;
			const unreadableYamlBase =
				managedArtifact !== undefined &&
				previousBase !== undefined &&
				previousBase.mergeKind === "opaque" &&
				previousBase.origin !== "adopted" &&
				nextBase?.mergeKind === "yaml"
					? yield* readBase(projectRoot, managedArtifact, previousBase).pipe(
							Effect.map(
								(base) =>
									base !== undefined &&
									threeWayMergeYaml(base, base, base) === undefined,
							),
						)
					: false;

			const descriptorsAreCompatible =
				(managedArtifact === undefined ||
					nextArtifact === undefined ||
					descriptorsCompatible(managedArtifact, nextArtifact)) &&
				!unreadableYamlBase;

			const canRebaseCurrentContent =
				file.artifactId !== undefined && nextArtifact !== undefined;

			const rebaseCurrentContent = (base: ArtifactBase) => {
				if (!canRebaseCurrentContent) return false;

				committedArtifacts[file.artifactId] = {
					...nextArtifact,
					base,
					hash: currentHash,
				};

				policyReadHashes.set(file.path, currentHash);

				return true;
			};

			const preserveUnchangedRender = (base: ArtifactBase) =>
				previousArtifact !== undefined &&
				(previousBase === undefined
					? managedArtifact?.hash === nextHash
					: previousBase.origin !== "adopted" &&
						previousBase.hash === nextHash) &&
				rebaseCurrentContent(base);

			if (currentHash === nextHash) {
				if (file.artifactId !== undefined && nextArtifact !== undefined)
					committedArtifacts[file.artifactId] = {
						...nextArtifact,
						hash: nextHash,
					};

				continue;
			}

			if (managedArtifact === undefined) {
				if (fileResolution === "forge") {
					writesToApply.push(file);
					continue;
				}

				if (
					appendsToUnmanagedFile(file.path) &&
					nextArtifact?.base?.mergeKind === "lines" &&
					requestedResolutions.get(file.path)?.resolution !== "user"
				) {
					const adopted = appendMissingLines(currentContent, file.content);
					const adoptedHash = yield* hashContent(adopted);

					policyReadHashes.set(file.path, currentHash);

					if (adoptedHash !== currentHash)
						writesToApply.push({ ...file, content: adopted });

					if (file.artifactId !== undefined && nextArtifact !== undefined)
						committedArtifacts[file.artifactId] = {
							...nextArtifact,
							hash: adoptedHash,
						};

					continue;
				}

				if (fileResolution === "user" && !isModuleMarker) {
					if (file.artifactId === undefined) {
						recordDeclined(file.path, currentContent, file.content);
						continue;
					}

					if (nextArtifact !== undefined) {
						committedArtifacts[file.artifactId] = {
							...nextArtifact,
							hash: currentHash,
							base: {
								hash: currentHash,
								mergeKind:
									nextArtifact.base === undefined ||
									nextArtifact.base.mergeKind === "text"
										? "opaque"
										: nextArtifact.base.mergeKind,
								origin: "adopted",
							},
						};

						preservedBaseContents.set(file.artifactId, currentContent);
						policyReadHashes.set(file.path, currentHash);
						recordDeclined(file.path, currentContent, file.content);
						continue;
					}
				}

				refusals.push({
					path: file.path,
					reason: "unmanaged-file-exists",
					operation: "write",
					resolvedBy: resolvedByFor(
						file.path,
						!isModuleMarker &&
							(file.artifactId === undefined || nextArtifact !== undefined),
					),
				});

				continue;
			}

			if (isModuleMarker) {
				writesToApply.push(file);
				continue;
			}

			if (!descriptorsAreCompatible) {
				if (currentHash === lastRender(managedArtifact)) {
					policyReadHashes.set(file.path, currentHash);
					writesToApply.push(file);
					continue;
				}

				if (fileResolution === "forge") {
					writesToApply.push(file);
					continue;
				}

				if (
					fileResolution === "user" &&
					rebaseCurrentContent(
						nextBase ?? { hash: nextHash, mergeKind: "opaque" },
					)
				) {
					recordDeclined(file.path, currentContent, file.content);
					continue;
				}

				refusals.push({
					path: file.path,
					reason: "managed-file-modified",
					operation: "write",
					resolvedBy: resolvedByFor(file.path, canRebaseCurrentContent),
				});

				continue;
			}

			if (
				filePolicy !== "accept-forge" &&
				currentHash === managedArtifact.hash &&
				previousBase !== undefined &&
				previousBase.hash === nextHash
			) {
				const storedBase = yield* readBase(
					projectRoot,
					managedArtifact,
					previousBase,
				);

				if (storedBase === file.content) {
					if (file.artifactId !== undefined && nextArtifact !== undefined)
						committedArtifacts[file.artifactId] = {
							...nextArtifact,
							base: previousBase,
							hash: currentHash,
						};

					continue;
				}
			}

			const currentIsPureRender =
				managedArtifact.base === undefined ||
				managedArtifact.base.hash === currentHash;

			if (
				currentHash === managedArtifact.hash &&
				currentIsPureRender &&
				previousBase?.origin !== "adopted"
			) {
				policyReadHashes.set(file.path, currentHash);
				writesToApply.push(file);
				continue;
			}

			const lineBase = lineMergeBase(managedArtifact, nextArtifact);
			if (
				lineBase !== undefined &&
				nextBase !== undefined &&
				canRebaseCurrentContent
			) {
				if (fileResolution === "forge") {
					writesToApply.push(file);
					continue;
				}

				if (lineBase.hash === nextHash) {
					committedArtifacts[file.artifactId] = {
						...nextArtifact,
						hash: managedArtifact.hash,
					};

					continue;
				}

				const stored = yield* readBase(projectRoot, managedArtifact, lineBase);
				const outcome =
					stored === undefined
						? undefined
						: threeWayMergeText(stored, currentContent, file.content);

				if (
					outcome?.kind === "merged" &&
					requestedResolutions.get(file.path) === undefined
				) {
					const mergedHash = yield* hashContent(outcome.content);
					const unchanged = mergedHash === currentHash;
					policyReadHashes.set(file.path, currentHash);

					if (!unchanged)
						writesToApply.push({ ...file, content: outcome.content });

					if (!unchanged && outcome.combined)
						mergedByLine.push(relocatePath(file.path, pendingChanges));

					committedArtifacts[file.artifactId] = {
						...nextArtifact,
						hash: unchanged ? managedArtifact.hash : mergedHash,
					};

					continue;
				}

				if (fileResolution === "user" && rebaseCurrentContent(nextBase)) {
					recordDeclined(file.path, stored ?? currentContent, file.content);
					continue;
				}

				refusals.push({
					path: file.path,
					reason:
						stored === undefined
							? "managed-base-damaged"
							: "managed-file-modified",
					operation: "write",
					resolvedBy: resolvedByFor(file.path, true),
				});

				continue;
			}

			if (
				nextBase?.mergeKind !== "yaml" &&
				previousBase?.mergeKind === "opaque"
			) {
				if (fileResolution === "forge") {
					writesToApply.push(file);
					continue;
				}

				const declinedBase =
					nextBase ??
					({
						hash: nextHash,
						mergeKind: "opaque",
					} satisfies ArtifactBase);

				if (preserveUnchangedRender(declinedBase)) continue;

				if (fileResolution === "user" && rebaseCurrentContent(declinedBase)) {
					const base = yield* readBase(
						projectRoot,
						managedArtifact,
						previousBase,
					).pipe(Effect.orElseSucceed(() => currentContent));

					recordDeclined(file.path, base ?? currentContent, file.content);
					continue;
				}

				refusals.push({
					path: file.path,
					reason: "managed-file-modified",
					operation: "write",
					resolvedBy: resolvedByFor(file.path, canRebaseCurrentContent),
				});

				continue;
			}

			const kind =
				nextBase?.mergeKind === "yaml" ? "yaml" : previousBase?.mergeKind;

			if (
				nextBase === undefined ||
				kind === undefined ||
				kind === "opaque" ||
				kind === "text"
			) {
				if (fileResolution === "forge") {
					writesToApply.push(file);
					continue;
				}

				const declinedBase =
					nextBase ??
					({
						hash: nextHash,
						mergeKind: "opaque",
					} satisfies ArtifactBase);

				if (preserveUnchangedRender(declinedBase)) continue;

				if (fileResolution === "user" && rebaseCurrentContent(declinedBase)) {
					if (managedArtifact.hash !== nextHash)
						recordDeclined(file.path, currentContent, file.content);

					continue;
				}

				refusals.push({
					path: file.path,
					reason: "managed-file-modified",
					operation: "write",
					resolvedBy: resolvedByFor(file.path, canRebaseCurrentContent),
				});

				continue;
			}

			const syntheticBase =
				previousBase === undefined || previousBase.origin === "adopted";

			const mergeBase = syntheticBase
				? kind === "json"
					? "{}\n"
					: ""
				: yield* readBase(projectRoot, managedArtifact, previousBase);

			if (mergeBase === undefined) {
				if (fileResolution === "forge") {
					writesToApply.push(file);
					continue;
				}

				if (fileResolution === "user" && rebaseCurrentContent(nextBase)) {
					recordDeclined(file.path, currentContent, file.content);
					continue;
				}

				refusals.push({
					reason: "managed-base-damaged",
					operation: "write",
					path: file.path,
					resolvedBy: resolvedByFor(file.path, canRebaseCurrentContent),
				});

				continue;
			}

			const mergedResult = yield* Effect.result(
				mergeSurface(
					kind,
					file.path,
					mergeBase,
					currentContent,
					file.content,
					conflictResolutionFor(file.path),
					(label) => resolutionFor(file.path, `${file.path} -> ${label}`),
					syntheticBase,
				),
			);

			if (Result.isFailure(mergedResult)) {
				const { reason } = mergedResult.failure;
				if (!isEditedFileReason(reason)) return yield* mergedResult.failure;

				if (fileResolution === "forge") {
					writesToApply.push(file);
					continue;
				}

				if (fileResolution === "user" && rebaseCurrentContent(nextBase)) {
					recordDeclined(file.path, mergeBase, file.content);
					continue;
				}

				refusals.push({
					path: file.path,
					reason,
					operation: "write",
					resolvedBy: resolvedByFor(file.path, canRebaseCurrentContent),
				});

				continue;
			}

			const merged = mergedResult.success;
			const discoveredConflicts: ApplyConflict[] = [];
			if ("json" in merged)
				for (const conflict of merged.conflicts)
					discoveredConflicts.push({
						base: valueAtPath(merged.json.base, conflict),
						forge: valueAtPath(merged.json.incoming, conflict),
						label: `${file.path} -> ${formatJsonPath(conflict)}`,
						resolvedBy: resolvedByFor(file.path, true),
						user: valueAtPath(merged.json.current, conflict),
					});
			else
				for (const [index, conflict] of merged.conflicts.entries()) {
					const values = merged.conflictValues?.[index];
					discoveredConflicts.push({
						base: values?.base,
						forge: values?.forge,
						label: `${file.path} -> ${conflict}`,
						resolvedBy: resolvedByFor(file.path, true),
						user: values?.user,
					});
				}

			const unresolvedConflicts = discoveredConflicts.filter(
				(conflict) =>
					resolutionFor(file.path, conflict.label, conflict) === undefined,
			);

			conflicts.push(...unresolvedConflicts);
			const conflictsResolved =
				discoveredConflicts.length > 0 && unresolvedConflicts.length === 0;

			if (merged.conflicts.length === 0 || conflictsResolved) {
				if (
					conflictsResolved &&
					discoveredConflicts.some(
						(conflict) =>
							resolutionFor(file.path, conflict.label, conflict) === "user",
					)
				) {
					const forgeMerged = yield* mergeSurface(
						kind,
						file.path,
						mergeBase,
						currentContent,
						file.content,
						"forge",
						() => "forge",
						syntheticBase,
					);

					recordDeclined(file.path, merged.merged, forgeMerged.merged);
				}

				if (conflictResolutionFor(file.path) !== undefined || conflictsResolved)
					policyReadHashes.set(file.path, currentHash);

				const mergedWrite = { ...file, content: merged.merged };

				const mergedHash = yield* hashContent(merged.merged);

				const unchanged = mergedHash === currentHash;
				if (!unchanged) writesToApply.push(mergedWrite);

				if (file.artifactId !== undefined && nextArtifact !== undefined)
					committedArtifacts[file.artifactId] = {
						...nextArtifact,
						hash: unchanged ? managedArtifact.hash : mergedHash,
					};
			}
		}

		const ungrouped = [...starterGroups.values()].flatMap((group) =>
			group.released && !group.grouped ? group.paths : [],
		);

		if (ungrouped.length > 0)
			released.push({ paths: ungrouped.sort(), heldBy: [...ungrouped] });

		for (const group of starterGroups.values())
			if (group.released && group.grouped)
				released.push({
					paths: group.paths.sort(),
					heldBy: group.heldBy.sort(),
				});

		for (const label of requestedResolutions.keys())
			if (!consumedResolutionLabels.has(label))
				return yield* new ApplyError({
					path: label,
					reason: "resolution-label-unknown",
					detail: `Resolution Label Unknown: ${label}`,
				});

		const preflight = {
			...classifyPreflight(refusals, conflicts),
			...(plan.removedRoots === undefined
				? {}
				: {
						outsideRemoval: [
							...new Set(
								[
									...refusals.map((refusal) => refusal.path),
									...conflicts.map(
										(conflict) =>
											conflict.label.split(" -> ")[0] ?? conflict.label,
									),
								].filter(
									(path) => policyFor(path, "accept-forge") !== "accept-forge",
								),
							),
						].sort(),
					}),
		};

		const refusal = refusals.length === 1 ? refusals[0] : undefined;
		if (refusal !== undefined && conflicts.length === 0)
			return yield* new ApplyError({
				path: refusal.path,
				reason: refusal.reason,
				preflight,
			});

		if (refusals.length > 0 || conflicts.length > 0)
			return yield* new ApplyError({
				path: refusals.length === 0 ? "managed surfaces" : "managed files",
				reason: "preflight-failed",
				detail: preflightMessage(refusals, conflicts),
				preflight,
			});

		const committedManifest = {
			...plan.manifest,
			cliVersion: cliVersion.version,
		} satisfies PreflightPhaseContract["result"]["committedManifest"];

		for (const [artifactId, artifact] of Object.entries(committedArtifacts)) {
			if (!isUserOwnedEnv(artifact.path)) continue;
			if (artifact.base !== undefined)
				return yield* new ApplyError({
					path: artifact.path,
					reason: "managed-base-forbidden",
				});

			delete committedArtifacts[artifactId];
		}

		const committedLockfile = {
			...plan.lockfile,
			artifacts: committedArtifacts,
		} satisfies PreflightPhaseContract["result"]["committedLockfile"];

		const previousStateBundle = {
			...(command === undefined ? {} : { command }),
			lockfile: previousLockfile,
			manifest: previousManifest,
			target,
		} satisfies PreflightPhaseContract["result"]["previousStateBundle"];

		const pureWritesById = new Map(
			plan.writes.flatMap((write) =>
				write.artifactId === undefined
					? []
					: [[write.artifactId, write.content]],
			),
		);

		for (const [artifactId, content] of [
			...Object.entries(plan.baseContents ?? {}),
			...preservedBaseContents,
		])
			pureWritesById.set(artifactId, content);

		const bases: PreflightPhaseContract["result"]["bases"] = new Map();
		for (const [artifactId, artifact] of Object.entries(
			committedLockfile.artifacts,
		)) {
			if (!artifactMatchesId(artifactId, artifact))
				return yield* new ApplyError({
					path: artifact.path,
					reason: "artifact-id-mismatch",
				});

			if (artifact.base === undefined) continue;
			if (!artifactDescriptorValid(artifact))
				return yield* new ApplyError({
					path: artifact.path,
					reason: "managed-base-forbidden",
				});

			const content = pureWritesById.get(artifactId);
			if (content === undefined)
				return yield* new ApplyError({
					path: artifact.path,
					reason: "managed-base-content-missing",
				});

			if ((yield* hashContent(content)) !== artifact.base.hash)
				return yield* new ApplyError({
					path: artifact.path,
					reason: "managed-base-hash-mismatch",
				});

			bases.set(artifact.base.hash, content);
		}

		const validateExistingBases = Effect.fn("Apply.validateExistingBases")(
			function* () {
				for (const hash of bases.keys()) {
					const baseRelative = `.forge/bases/${hash}`;
					const destination = yield* ensureContained(projectRoot, baseRelative);
					if (!(yield* pathExists(destination, baseRelative))) continue;
					if (previousBaseHashes.has(hash)) {
						const info = yield* fs.stat(destination).pipe(
							Effect.mapError(
								(cause) =>
									new ApplyError({
										path: baseRelative,
										reason: "file-read-failed",
										cause,
									}),
							),
						);

						if (info.type === "File") continue;

						return yield* new ApplyError({
							path: baseRelative,
							reason: "managed-base-hash-mismatch",
						});
					}

					const existing = yield* readFile(destination, baseRelative);
					if ((yield* hashContent(existing)) !== hash)
						return yield* new ApplyError({
							path: baseRelative,
							reason: "managed-base-hash-mismatch",
						});
				}
			},
		);

		const revalidatePolicyInputs = Effect.fn("Apply.revalidatePolicyInputs")(
			function* () {
				for (const [relativePath, expectedHash] of policyReadHashes) {
					const fullPath = yield* ensureContained(projectRoot, relativePath);
					const exists = yield* pathExists(fullPath, relativePath);
					const currentHash = exists
						? yield* readFile(fullPath, relativePath).pipe(
								Effect.flatMap(hashContent),
							)
						: undefined;

					if (currentHash === expectedHash) continue;
					return yield* new ApplyError({
						path: relativePath,
						reason: "managed-file-modified",
						preflight: {
							refusals: [
								{
									path: relativePath,
									reason: "managed-file-modified",
									operation: "write",
									resolvedBy:
										wholeFilePolicy === "refuse"
											? resolutionFlags
											: [wholeFilePolicy],
								},
							],
							hasConflicts: false,
							hasManagedRemovals: false,
							hasManagedRefusals: true,
							hasUnmanagedRefusals: false,
							hasUnmanagedRemovals: false,
						},
					});
				}
			},
		);

		yield* validateExistingBases();

		const report = {
			released: released.sort((left, right) =>
				String(left.paths).localeCompare(String(right.paths)),
			),
			retained: retained.sort(),
			dropped: dropped.sort((left, right) =>
				left.path.localeCompare(right.path),
			),
			mergedByLine: mergedByLine.sort(),
			declined: declined.sort((left, right) =>
				left.path.localeCompare(right.path),
			),
		};

		const applied: ApplyChanges = {
			written: writesToApply
				.map((write) => relocatePath(write.path, pendingChanges))
				.sort(),
			removed: removalsToApply
				.map((path) => relocatePath(path, pendingChanges))
				.sort(),
			moved: pending.map(({ from, to }) => ({ from, to })),
		};

		const preview: ApplyPreview = {
			...applied,
			result: reportResult(report, false, applied),
		};

		const commitPrepared = Effect.gen(function* () {
			const stagingRootRelative = ".forge";
			const stagingRoot = yield* ensureContained(
				projectRoot,
				stagingRootRelative,
			);

			yield* fs.makeDirectory(stagingRoot, { recursive: true }).pipe(
				Effect.mapError(
					(cause) =>
						new ApplyError({
							path: stagingRootRelative,
							reason: "staging-directory-failed",
							cause,
						}),
				),
			);

			const stagingDirectory = yield* fs
				.makeTempDirectory({
					directory: stagingRoot,
					prefix: `.staging-${process.pid}-`,
				})
				.pipe(
					Effect.mapError(
						(cause) =>
							new ApplyError({
								path: stagingRootRelative,
								reason: "staging-directory-failed",
								cause,
							}),
					),
				);

			const stagingRelative = relative(resolve(projectRoot), stagingDirectory);
			yield* ensureContained(projectRoot, stagingRelative);

			const stageWrite = Effect.fn("Apply.stageWrite")(function* (
				relativePath: string,
				content: string,
			) {
				const stagedRelative = `${stagingRelative}/${relativePath}`;
				const stagedPath = yield* ensureContained(projectRoot, stagedRelative);

				yield* fs.makeDirectory(dirname(stagedPath), { recursive: true }).pipe(
					Effect.mapError(
						(cause) =>
							new ApplyError({
								path: stagedRelative,
								reason: "staged-directory-write-failed",
								cause,
							}),
					),
				);

				yield* fs.writeFileString(stagedPath, content).pipe(
					Effect.mapError(
						(cause) =>
							new ApplyError({
								path: stagedRelative,
								reason: "staged-file-write-failed",
								cause,
							}),
					),
				);

				return stagedPath;
			});

			const currentHashes = new Map(
				resolvedWrites.map((write) => [write.file.path, write.current?.hash]),
			);

			const approvedHash = Effect.fn("Apply.approvedHash")(function* (
				path: string,
			) {
				if (currentHashes.has(path)) return currentHashes.get(path);

				const content = observed.get(path);
				return content === undefined
					? yield* currentHash(projectRoot, path)
					: yield* hashContent(content);
			});

			const commit = Effect.gen(function* () {
				const stagedRelative = (stagedPath: string) =>
					relative(resolve(projectRoot), stagedPath);

				const writes: Array<Publication["writes"][number]> = [];
				for (const write of writesToApply) {
					const before = yield* approvedHash(write.path);

					writes.push({
						path: relocatePath(write.path, pendingChanges),
						staged: stagedRelative(
							yield* stageWrite(
								`files/${write.path}`,
								byteOrderMarked.has(write.path)
									? `${BYTE_ORDER_MARK}${write.content}`
									: write.content,
							),
						),
						...(before === undefined ? {} : { before }),
						after: yield* hashContent(
							write.content.startsWith(BYTE_ORDER_MARK)
								? write.content.slice(BYTE_ORDER_MARK.length)
								: write.content,
						),
					});
				}

				const stagedBases: Array<Publication["bases"][number]> = [];
				for (const [hash, content] of bases)
					stagedBases.push({
						hash,
						staged: stagedRelative(yield* stageWrite(`bases/${hash}`, content)),
					});

				for (const change of declined)
					yield* stageWrite(`declined/${change.path}.diff`, change.diff);

				const removals: Array<Publication["removals"][number]> = [];
				for (const source of removalsToApply) {
					const hash = yield* approvedHash(source);

					removals.push({
						path: relocatePath(source, pendingChanges),
						...(hash === undefined ? {} : { hash }),
					});
				}

				const manifestContent = formatJson(encodeManifest(committedManifest), {
					compact: false,
				});

				const lockfileContent = formatJson(encodeLockfile(committedLockfile), {
					compact: false,
				});

				const publication: Publication = {
					staging: stagingRelative,
					moves: pending.map((move) => ({
						from: move.from,
						to: move.to,
						moduleId: move.moduleId,
					})),
					removals,
					writes,
					bases: stagedBases,
					manifest: stagedRelative(
						yield* stageWrite("state/manifest.json", manifestContent),
					),
					manifestHash: yield* hashContent(manifestContent),
					lockfile: stagedRelative(
						yield* stageWrite("state/lock.json", lockfileContent),
					),
					lockfileHash: yield* hashContent(lockfileContent),
					...(declined.length === 0
						? {}
						: { declined: `${stagingRelative}/declined` }),
					...(options.followUp === undefined
						? {}
						: { followUp: options.followUp }),
					report,
				};

				yield* ensureContained(projectRoot, ".forge/declined");
				if (publication.declined !== undefined)
					yield* ensureContained(projectRoot, publication.declined);

				const stagedJournal = yield* stageWrite(
					"state/previous-state.json",
					formatJson(
						encodeStateBundle({ ...previousStateBundle, publication }),
						{
							compact: false,
						},
					),
				);

				yield* validateExistingBases();
				yield* revalidatePolicyInputs();

				const reportsSaved = yield* Effect.uninterruptible(
					Effect.gen(function* () {
						const journalPath = yield* ensureContained(
							projectRoot,
							".forge/state.json",
						);

						yield* fs.rename(stagedJournal, journalPath).pipe(
							Effect.mapError(
								(cause) =>
									new ApplyError({
										path: ".forge/state.json",
										reason: "atomic-state-backup-failed",
										cause,
									}),
							),
						);

						return yield* publish(projectRoot, publication, command, false);
					}),
				);

				yield* finishPublication(projectRoot, publication, committedLockfile);
				return reportsSaved;
			}).pipe(
				Effect.onError(() =>
					pathExists(
						join(projectRoot, ".forge/state.json"),
						".forge/state.json",
					).pipe(
						Effect.flatMap((journaled) =>
							journaled
								? Effect.void
								: fs
										.remove(stagingDirectory, { recursive: true })
										.pipe(Effect.ignore),
						),
						Effect.ignore,
					),
				),
			);

			const reportsSaved = yield* commit;
			return reportResult(report, reportsSaved, applied);
		});

		return { preview, commitPrepared };
	});

	const applyPlan = Effect.fn("Apply.applyPlan")(function* (
		projectRoot: string,
		plan: ApplyPlan,
		options: ApplyOptions = {},
	) {
		const run = yield* identifyRun(plan, options);
		const resumed = yield* recoverInterruptedRun(
			projectRoot,
			run.command,
			run.target,
		);

		if (resumed !== undefined) return resumed;

		const prepared = yield* preflight(projectRoot, plan, options, run);
		return yield* prepared.commitPrepared;
	});

	const previewPlan = Effect.fn("Apply.previewPlan")(function* (
		projectRoot: string,
		plan: ApplyPlan,
		options: ApplyOptions = {},
	) {
		const run = yield* identifyRun(plan, options);
		const journal = yield* State.readStateBundle(projectRoot);
		if (journal !== undefined)
			return yield* new StateError({
				filePath: join(projectRoot, ".forge/state.json"),
				reason: "command-interrupted",
				...(journal.command === undefined || journal.publication === undefined
					? {}
					: { interruptedCommand: journal.command }),
			});

		const prepared = yield* preflight(projectRoot, plan, options, run);
		return prepared.preview;
	});

	return { applyPlan, previewPlan, resume };
});

type ApplyService = Effect.Success<typeof makeApply>;

export class Apply extends Context.Service<Apply, ApplyService>()("Apply") {
	static readonly Default = Layer.effect(Apply, makeApply);
	static readonly applyPlan = (
		...args: Parameters<ApplyService["applyPlan"]>
	) => Apply.use((service) => service.applyPlan(...args));
	static readonly previewPlan = (
		...args: Parameters<ApplyService["previewPlan"]>
	) => Apply.use((service) => service.previewPlan(...args));
	static readonly resume = (...args: Parameters<ApplyService["resume"]>) =>
		Apply.use((service) => service.resume(...args));
}
