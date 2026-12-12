import { basename } from "node:path";
import { artifactFilePath, artifactModuleId } from "../artifact-id";
import { MODULE_CONFIG_FILE } from "../config";
import type { Manifest } from "../state-format";

export type FileAttribute =
	| "user-owned"
	| "appends-when-unmanaged"
	| "module-marker";

export type FileAttributes = Readonly<Record<string, FileAttribute>>;

const conventional: ReadonlyMap<string, FileAttribute> = new Map([
	[".env", "user-owned"],
	[".gitattributes", "appends-when-unmanaged"],
]);

function marksModule(
	artifactId: string | undefined,
	manifest: Manifest,
): boolean {
	const moduleId = artifactModuleId(artifactId ?? "");
	const root =
		moduleId === undefined ? undefined : manifest.modules[moduleId]?.root;

	return (
		root !== undefined &&
		artifactFilePath(artifactId ?? "") === `${root}/${MODULE_CONFIG_FILE}`
	);
}

export function writeAttribute(
	attributes: FileAttributes | undefined,
	manifest: Manifest,
	write: { readonly path: string; readonly artifactId?: string },
): FileAttribute | undefined {
	const explicit = attributes?.[write.path];
	if (explicit !== undefined) return explicit;

	const named = conventional.get(basename(write.path));
	if (named === "user-owned") return named;

	return marksModule(write.artifactId, manifest) ? "module-marker" : named;
}

export function removalAttribute(
	attributes: FileAttributes | undefined,
	planned: string,
	path: string,
): FileAttribute | undefined {
	const explicit = attributes?.[planned];
	if (explicit !== undefined) return explicit;

	return basename(path) === MODULE_CONFIG_FILE
		? "module-marker"
		: conventional.get(basename(path));
}

export function isUserOwned(
	attributes: FileAttributes | undefined,
	path: string,
): boolean {
	return (
		(attributes?.[path] ?? conventional.get(basename(path))) === "user-owned"
	);
}
