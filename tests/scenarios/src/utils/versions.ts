import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LockfileSchema } from "@ryuugg/core";
import { Schema } from "effect";
import { readLockfile, type ScenarioProject, writeJson } from "./harness";

export interface PlantedVersion {
	readonly base: string;
	readonly project: string;
}

function versionPattern(path: string, name: string): RegExp {
	return path.endsWith(".yaml")
		? new RegExp(`^(\\s+"?${name}"?:\\s*)(\\S+)`, "m")
		: new RegExp(`("${name}":\\s*")([^"]+)`);
}

export function readVersion(
	content: string,
	path: string,
	name: string,
): string {
	const version = versionPattern(path, name).exec(content)?.[2];
	if (version === undefined) throw new Error(`Missing Version: ${name}`);
	return version;
}

function withVersion(
	content: string,
	path: string,
	name: string,
	version: string,
): string {
	return content.replace(versionPattern(path, name), `$1${version}`);
}

export async function plantBase(
	workspace: ScenarioProject,
	path: string,
	edit: (content: string) => string,
) {
	const lock = await readLockfile(workspace.projectRoot);

	const [id, artifact] =
		Object.entries(lock.artifacts).find(([, entry]) => entry.path === path) ??
		[];

	if (id === undefined || artifact?.base === undefined)
		throw new Error(`Missing Base: ${path}`);

	const basePath = join(workspace.projectRoot, ".forge/bases");
	const oldBase = await readFile(join(basePath, artifact.base.hash), "utf-8");
	const newBase = edit(oldBase);
	const hash = createHash("sha256").update(newBase).digest("hex");

	await writeFile(join(basePath, hash), newBase);
	await writeJson(
		join(workspace.projectRoot, ".forge/lock.json"),
		Schema.encodeSync(LockfileSchema)({
			artifacts: {
				...lock.artifacts,
				[id]: { ...artifact, base: { ...artifact.base, hash }, hash },
			},
		}),
	);

	return newBase;
}

export async function plantVersion(
	workspace: ScenarioProject,
	path: string,
	name: string,
	{ base, project }: PlantedVersion,
) {
	await plantBase(workspace, path, (content) =>
		withVersion(content, path, name, base),
	);

	const filePath = join(workspace.projectRoot, path);
	const current = await readFile(filePath, "utf-8");
	await writeFile(filePath, withVersion(current, path, name, project));
}
