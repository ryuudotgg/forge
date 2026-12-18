import { createHash } from "node:crypto";
import { posix, sep } from "node:path";
import { Effect } from "effect";
import {
	addonFile,
	checkedFile,
	installedAddons,
	openCheckedFile,
	sameFile,
} from "./addon-files";
import { isUserOwned } from "./apply/attributes";
import { hashContent } from "./apply/disk";
import { artifactModuleId, targetKey } from "./artifact-id";
import { ForgeError, THIRD_PARTY_REGISTRIES_MESSAGE } from "./errors";
import { readInspectionState } from "./inspection-state";
import { projectPath } from "./project-file";
import { validBaseHash } from "./state";
import type { LockfileArtifact, Manifest } from "./state-format";

export interface InspectedFile {
	readonly detached?: true;
	readonly path: string;
	readonly contributors: readonly string[];
	readonly targets: readonly string[];
	readonly policy: "managed" | "shared" | "starter" | "user" | "unmanaged";
	readonly status: "unchanged" | "modified" | "missing" | "unknown";
}

type Ownership = Omit<InspectedFile, "path" | "status"> & {
	readonly hash: string;
};

function invalidState() {
	return new ForgeError({
		message:
			"We couldn't read this project's Forge metadata. Check the files in .forge.",
	});
}

function policyOf(artifact: LockfileArtifact) {
	if (artifact.owner === "user" || isUserOwned(undefined, artifact.path))
		return "user";

	if (artifact.update === "starter") return "starter";

	return artifact.kind === "surface" ? "shared" : "managed";
}

function installTargets(manifest: Manifest) {
	const byDefinition = new Map<string, Set<string>>();
	function add(id: string, key: string) {
		const targets = byDefinition.get(id) ?? new Set<string>();
		targets.add(key);
		byDefinition.set(id, targets);
	}

	for (const { definitionId, targets } of manifest.installs)
		for (const target of targets) add(definitionId, targetKey(target));

	const installed = new Set(byDefinition.keys());
	for (const [moduleId, module] of Object.entries(manifest.modules))
		for (const id of module.definitionIds)
			if (!installed.has(id)) add(id, targetKey({ kind: "module", moduleId }));

	return (artifactId: string, contributors: readonly string[]) => {
		const moduleId = artifactModuleId(artifactId);
		const local = moduleId
			? targetKey({ kind: "module", moduleId })
			: "project";

		const targets = new Set<string>();
		for (const contributor of contributors) {
			const keys = byDefinition.get(contributor);
			if (!keys) continue;
			if (keys.has(local)) targets.add(local);
			else for (const key of keys) targets.add(key);
		}

		return [...targets].sort();
	};
}

const ownership = Effect.fn("Inspect.ownership")(function* (root: string) {
	const { manifest, lockfile: lock, verify } = yield* readInspectionState(root);
	const targetsOf = installTargets(manifest);
	const files = new Map<string, Ownership>();
	for (const [id, artifact] of Object.entries(lock.artifacts)) {
		const { path, definitionIds, hash } = artifact;

		const contributors = [...new Set(definitionIds)].sort();
		files.set(path, {
			contributors,
			targets: targetsOf(id, contributors),
			policy: policyOf(artifact),
			...(artifact.detached ? { detached: artifact.detached } : {}),
			hash,
		});
	}

	const imports = manifest.imports ?? [];
	for (const addon of yield* installedAddons(root, imports))
		for (const file of addon.files)
			files.set(file.path, {
				contributors: [addon.record.name],
				targets: ["project"],
				policy: "managed",
				hash: yield* hashContent(file.content),
			});

	return { files, verify };
});

const statusOf = Effect.fn("Inspect.status")(
	function* (root: string, path: string, file: Ownership | undefined) {
		if (!file || isUserOwned(undefined, path) || !validBaseHash(file.hash)) {
			const absolute = yield* addonFile(root, path, "state");
			return file && !absolute ? "missing" : "unknown";
		}

		const opened = yield* openCheckedFile(root, path, "state");
		if (!opened) return "missing";

		const hash = createHash("sha256");
		const block = new Uint8Array(64 * 1024);
		while (true) {
			const count = yield* opened.handle.read(block);
			if (!count) break;
			hash.update(block.subarray(0, count));
		}

		return hash.digest("hex") === file.hash ? "unchanged" : "modified";
	},
	Effect.scoped,
	(effect, _root, path) =>
		effect.pipe(
			Effect.catchTag("PlatformError", () =>
				Effect.fail(
					new ForgeError({ path, message: `We couldn't read ${path}.` }),
				),
			),
		),
);

const recordedPath = Effect.fn("Inspect.recordedPath")(function* (
	root: string,
	path: string,
	files: ReadonlyMap<string, Ownership>,
) {
	if (files.has(path)) return path;

	const requested = yield* checkedFile(root, path, "state");
	if (!requested) return path;

	for (const candidate of files.keys()) {
		if (candidate.toLowerCase() !== path.toLowerCase()) continue;
		const other = yield* checkedFile(root, candidate, "state");
		if (other && sameFile(requested.info, other.info)) return candidate;
	}

	return path;
});

export const inspectProject = Effect.fn("Inspect.project")(function* (
	root: string,
	requested?: string,
) {
	const input = requested?.replaceAll(sep, "/");
	const lookup = input === undefined ? undefined : posix.normalize(input);
	if (
		lookup !== undefined &&
		(!projectPath(lookup) || input?.split("/").includes(".."))
	)
		return yield* new ForgeError({
			message: "Use a file path relative to the project root.",
		});

	const { files, verify } = yield* ownership(root).pipe(
		Effect.catchTags({
			ForgeError: () => Effect.fail(invalidState()),
			UnsupportedRegistries: () =>
				Effect.fail(
					new ForgeError({ message: THIRD_PARTY_REGISTRIES_MESSAGE }),
				),
			ManifestMissing: () =>
				Effect.fail(
					new ForgeError({ message: "Run forge inspect in a Forge project." }),
				),
		}),
	);

	const paths =
		lookup === undefined
			? [...files.keys()].sort()
			: [yield* recordedPath(root, lookup, files)];

	const report: InspectedFile[] = [];
	for (const path of paths) {
		const file = files.get(path);
		report.push({
			path,
			contributors: file?.contributors ?? [],
			targets: file?.targets ?? [],
			policy: file?.policy ?? "unmanaged",
			...(file?.detached ? { detached: file.detached } : {}),
			status: yield* statusOf(root, path, file),
		});
	}

	yield* verify;
	return report;
});
