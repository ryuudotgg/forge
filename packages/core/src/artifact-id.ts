import { MODULE_CONFIG_FILE } from "./config";
import type { InstallTarget, LockfileArtifactKind } from "./state-format";

export function targetKey(target: InstallTarget) {
	return target.kind === "project" ? "project" : `module:${target.moduleId}`;
}

export function artifactId(
	target: InstallTarget,
	kind: LockfileArtifactKind,
	name: string,
) {
	return `${targetKey(target)}:${kind}:${name}`;
}

export function moduleMarker(module: {
	readonly id: string;
	readonly root: string;
}) {
	const target: InstallTarget = { kind: "module", moduleId: module.id };
	const path = `${module.root}/${MODULE_CONFIG_FILE}`;
	return {
		artifactId: artifactId(target, "file", path),
		path,
		target,
		targetKey: `${module.id}:${MODULE_CONFIG_FILE}`,
	};
}

const pattern = /^(?:project|module:([^:]+)):(file|surface):(.+)$/s;
export function artifactIdParts(id: string):
	| {
			readonly target: InstallTarget;
			readonly kind: LockfileArtifactKind;
			readonly rest: string;
	  }
	| undefined {
	const [, moduleId, kind, rest] = pattern.exec(id) ?? [];
	if (rest === undefined || (kind !== "file" && kind !== "surface"))
		return undefined;

	const target: InstallTarget =
		moduleId === undefined ? { kind: "project" } : { kind: "module", moduleId };

	return { target, kind, rest };
}

export function artifactModuleId(id: string): string | undefined {
	return /^module:([^:]+):/.exec(id)?.[1];
}

export function artifactFilePath(id: string): string | undefined {
	const parts = artifactIdParts(id);
	return parts?.kind === "file" && parts.target.kind === "module"
		? parts.rest
		: undefined;
}
