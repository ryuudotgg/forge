import { basename } from "node:path";
import { Result } from "effect";
import { ForgeError } from "../errors";
import { envResidue, threeWayMergeEnv } from "../merge/env";
import { formatJsonPath, jsonResidue, threeWayMergeJson } from "../merge/json";
import {
	editJsonDocument,
	type JsonDocument,
	jsonDialect,
	parseJsonDocument,
} from "../merge/json-document";
import { sectionResidue, threeWayMergeSections } from "../merge/lines";
import type {
	MergeConflictResolution,
	MergeConflictResolver,
} from "../merge/types";
import {
	dependencyVersionPath,
	pnpmCatalogPath,
	type VersionPaths,
} from "../merge/version";
import { threeWayMergeYaml } from "../merge/yaml";
import { sortDependencyBlocks } from "../sort/package-json";
import type { FileMergeKind, SurfaceMergeKind } from "../state-format";

export type EditedReason = "managed-file-modified" | "managed-file-unreadable";

export type MergeFailure =
	| { readonly _tag: "Edited"; readonly reason: EditedReason }
	| { readonly _tag: "Fatal"; readonly error: ForgeError };

export interface ConflictDraft {
	readonly label: string;
	readonly base: unknown;
	readonly forge: unknown;
	readonly user: unknown;
}

export interface SurfaceMerge {
	readonly merged: string;
	readonly conflicts: ReadonlyArray<ConflictDraft>;
}

export interface SurfaceMergeRequest {
	readonly kind: SurfaceMergeKind | FileMergeKind;
	readonly path: string;
	readonly base: string;
	readonly current: string;
	readonly incoming: string;
	readonly resolution: MergeConflictResolution | undefined;
	readonly resolveConflict: MergeConflictResolver;
	readonly syntheticBase: boolean;
}

const edited = (reason: EditedReason): MergeFailure => ({
	_tag: "Edited",
	reason,
});

const fatal = (path: string, message: string): MergeFailure => ({
	_tag: "Fatal",
	error: new ForgeError({ path, message }),
});

function versionPathsFor(path: string): VersionPaths | undefined {
	const name = basename(path);
	if (name === "pnpm-workspace.yaml") return pnpmCatalogPath;
	if (name === "package.json") return dependencyVersionPath;

	return undefined;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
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

function parseJson(
	content: string,
	path: string,
	failure: MergeFailure,
): Result.Result<JsonDocument, MergeFailure> {
	const document = parseJsonDocument(content, jsonDialect(path));
	return document === undefined
		? Result.fail(failure)
		: Result.succeed(document);
}

const parseManaged = (content: string, path: string) =>
	parseJson(content, path, fatal(path, "Managed JSON Parse Failed"));

const parseCurrent = (content: string, path: string) =>
	parseJson(content, path, edited("managed-file-unreadable"));

export function renderMergedJson(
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

function mergeYaml(
	request: SurfaceMergeRequest,
): Result.Result<SurfaceMerge, MergeFailure> {
	const { path, base, current, incoming } = request;
	for (const { document, content } of [
		{ document: "base", content: base },
		{ document: "incoming", content: incoming },
	])
		if (threeWayMergeYaml(content, content, content) === undefined)
			return Result.fail(
				fatal(path, `Managed YAML Parse Failed: ${path} (${document})`),
			);

	const merged = threeWayMergeYaml(base, current, incoming, {
		resolution: request.resolution,
		resolveConflict: request.resolveConflict,
		syntheticBase: request.syntheticBase,
		versionPaths: versionPathsFor(path),
	});

	return merged === undefined
		? Result.fail(edited("managed-file-modified"))
		: Result.succeed(lineMerge(path, merged));
}

function lineMerge(
	path: string,
	merged: {
		readonly merged: string;
		readonly conflicts: ReadonlyArray<string>;
		readonly conflictValues?: ReadonlyArray<{
			readonly base?: string;
			readonly forge?: string;
			readonly user?: string;
		}>;
	},
): SurfaceMerge {
	return {
		merged: merged.merged,
		conflicts: merged.conflicts.map((conflict, index) => {
			const values = merged.conflictValues?.[index];
			return {
				label: `${path} -> ${conflict}`,
				base: values?.base,
				forge: values?.forge,
				user: values?.user,
			};
		}),
	};
}

function mergeJson(
	request: SurfaceMergeRequest,
): Result.Result<SurfaceMerge, MergeFailure> {
	const { path } = request;
	const base = parseManaged(request.base, path);
	if (Result.isFailure(base)) return Result.fail(base.failure);

	const current = parseCurrent(request.current, path);
	if (Result.isFailure(current)) return Result.fail(current.failure);

	const incoming = parseManaged(request.incoming, path);
	if (Result.isFailure(incoming)) return Result.fail(incoming.failure);

	const json = {
		base: base.success.value,
		current: current.success.value,
		incoming: incoming.success.value,
	};

	const result = threeWayMergeJson(json.base, json.current, json.incoming, {
		resolution: request.resolution,
		preserveDependencyRemovals: basename(path) === "package.json",
		versionPaths: versionPathsFor(path),
		resolveConflict: (conflict) =>
			request.resolveConflict(formatJsonPath(conflict)),
	});

	return Result.succeed({
		merged: renderMergedJson(path, current.success, result.merged),
		conflicts: result.conflicts.map((conflict) => ({
			label: `${path} -> ${formatJsonPath(conflict)}`,
			base: valueAtPath(json.base, conflict),
			forge: valueAtPath(json.incoming, conflict),
			user: valueAtPath(json.current, conflict),
		})),
	});
}

export function mergeSurface(
	request: SurfaceMergeRequest,
): Result.Result<SurfaceMerge, MergeFailure> {
	const { kind, path, base, current, incoming } = request;
	if (kind === "yaml") return mergeYaml(request);
	if (kind === "env")
		return Result.succeed(
			lineMerge(
				path,
				threeWayMergeEnv(
					base,
					current,
					incoming,
					request.resolution,
					request.resolveConflict,
				),
			),
		);

	if (kind === "lines")
		return Result.succeed(
			lineMerge(
				path,
				threeWayMergeSections(
					base,
					current,
					incoming,
					request.resolution,
					request.resolveConflict,
				),
			),
		);

	return mergeJson(request);
}

export function surfaceResidue(
	kind: SurfaceMergeKind,
	path: string,
	base: string,
	current: string,
): Result.Result<string, MergeFailure> {
	if (kind === "env") return Result.succeed(envResidue(base, current));
	if (kind === "lines") return Result.succeed(sectionResidue(base, current));

	const baseDocument = parseManaged(base, path);
	if (Result.isFailure(baseDocument)) return Result.fail(baseDocument.failure);

	const currentDocument = parseCurrent(current, path);
	if (Result.isFailure(currentDocument))
		return Result.fail(currentDocument.failure);

	const document = currentDocument.success;
	const residue = jsonResidue(baseDocument.success.value, document.value);
	if (Object.keys(residue).length === 0 && document.comments === 0)
		return Result.succeed("");

	const rendered = renderMergedJson(path, document, residue);
	const kept = parseJsonDocument(rendered, document.dialect);
	return (kept?.comments ?? 0) < document.comments
		? Result.fail(edited("managed-file-modified"))
		: Result.succeed(rendered);
}
