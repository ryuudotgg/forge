import { posix } from "node:path";
import { Effect } from "effect";
import { artifactId, moduleMarker, targetKey } from "../artifact-id";
import { ForgeError } from "../errors";
import { formatJson } from "../format/json";
import { hashContentHex } from "../hash";
import { textMergeEligible } from "../merge/text";
import type { PlannedFile, ProjectPlan } from "../planner";
import type {
	ManagedModuleRecord,
	TargetedLeafFile,
} from "../planner-evaluation";
import { previousLockfileAtNextRoots } from "../relocation";
import type { RenderedArtifact } from "../renderer";
import type {
	InstallRecord,
	InstallTarget,
	Lockfile,
	LockfileArtifact,
	Manifest,
} from "../state-format";
import { listAnd, writtenBy } from "./messages";
import type { Rendered } from "./render";
import type { Selected } from "./select";
import type { Targeted } from "./target";

function mergeInstallRecords(installs: ReadonlyArray<InstallRecord>) {
	const records = new Map<string, InstallTarget[]>();
	for (const install of installs) {
		const targets = [...(records.get(install.definitionId) ?? [])];
		for (const target of install.targets) {
			const key = targetKey(target);
			if (targets.some((entry) => targetKey(entry) === key)) continue;
			targets.push(target);
		}

		records.set(install.definitionId, targets);
	}

	return [...records.entries()].map(([definitionId, targets]) => ({
		definitionId,
		targets,
	}));
}

const buildManifest = Effect.fn("Planner.buildManifest")(function* (
	config: Record<string, unknown>,
	installs: ReadonlyArray<InstallRecord>,
	modules: ReadonlyArray<ManagedModuleRecord>,
) {
	return {
		config,
		installs: mergeInstallRecords(installs),
		modules: Object.fromEntries(
			modules.map((module) => [
				module.id,
				{
					definitionIds: [...module.definitionIds],
					root: module.root,
				},
			]),
		),
	} satisfies Manifest;
});

const hashString = Effect.fn("Planner.hashString")(function* (content: string) {
	return yield* hashContentHex(
		content,
		(cause) => new ForgeError({ message: "Content Hash Failed", cause }),
	);
});

const buildLockfile = Effect.fn("Planner.buildLockfile")(function* (
	managedModules: ReadonlyArray<ManagedModuleRecord>,
	renderedSurfaces: ReadonlyArray<RenderedArtifact>,
	leafFiles: ReadonlyArray<TargetedLeafFile>,
) {
	const artifacts: Record<string, LockfileArtifact> = {};
	for (const artifact of renderedSurfaces) {
		const hash = yield* hashString(artifact.content);
		const mergeKind = artifact.mergeKind;
		artifacts[artifactId(artifact.bucket, "surface", artifact.key)] = {
			...(mergeKind === undefined
				? {}
				: {
						base: {
							hash,
							mergeKind,
							...(artifact.cells === undefined
								? {}
								: { cells: artifact.cells }),
						},
					}),
			definitionIds: [...artifact.definitionIds],
			hash,
			kind: "surface",
			path: artifact.path,
			...(artifact.update === "starter" ? { update: "starter" } : {}),
		};
	}

	for (const module of managedModules) {
		const hash = yield* hashString(
			formatJson(module.config, { compact: true }),
		);

		const marker = moduleMarker(module);
		artifacts[marker.artifactId] = {
			definitionIds: [...module.definitionIds],
			hash,
			kind: "file",
			path: marker.path,
		};
	}

	for (const file of leafFiles) {
		const hash = yield* hashString(file.content);
		const path = String(file.path);
		const mergeKind =
			file.mergeKind ??
			(textMergeEligible({
				generated: file.generated,
				path,
				update: file.update,
			})
				? "text"
				: undefined);

		artifacts[artifactId(file.bucket, "file", path)] = {
			...(mergeKind === undefined ? {} : { base: { hash, mergeKind } }),
			...(file.generated === true ? { generated: true } : {}),
			definitionIds: [...file.generators],
			hash,
			kind: "file",
			path,
			...(file.update === "starter" ? { update: "starter" } : {}),
		};
	}

	return { artifacts } satisfies Lockfile;
});

const buildWrites = (
	modules: ReadonlyArray<ManagedModuleRecord>,
	renderedSurfaces: ReadonlyArray<RenderedArtifact>,
	leafFiles: ReadonlyArray<TargetedLeafFile>,
) =>
	Effect.gen(function* () {
		const writes: PlannedFile[] = [];
		for (const module of modules)
			writes.push({
				...moduleMarker(module),
				content: formatJson(module.config, { compact: true }),
				definitionIds: [module.config.template.id],
				kind: "file",
			});

		for (const artifact of renderedSurfaces)
			writes.push({
				artifactId: artifactId(artifact.bucket, "surface", artifact.key),
				content: artifact.content,
				definitionIds: artifact.definitionIds,
				kind: "surface",
				path: artifact.path,
				...(artifact.update === undefined ? {} : { update: artifact.update }),
				target: artifact.bucket,
				targetKey:
					artifact.bucket.kind === "project"
						? artifact.key
						: `${artifact.bucket.moduleId}:${artifact.key}`,
			});

		for (const file of leafFiles)
			writes.push({
				artifactId: artifactId(file.bucket, "file", String(file.path)),
				content: file.content,
				definitionIds: file.generators,
				kind: "file",
				path: String(file.path),
				...(file.update === undefined ? {} : { update: file.update }),
				...(file.group === undefined ? {} : { group: file.group }),
				target: file.bucket,
				targetKey:
					file.bucket.kind === "project"
						? String(file.path)
						: `${file.bucket.moduleId}:${String(file.path)}`,
			});

		const markerOwners = new Map(
			modules.map((module) => [
				moduleMarker(module).artifactId,
				module.definitionIds,
			]),
		);

		const ownersOf = (write: PlannedFile) =>
			markerOwners.get(write.artifactId) ?? write.definitionIds;

		const byPath = new Map<string, PlannedFile>();
		for (const write of writes) {
			const destination = posix.resolve("/", write.path).toLowerCase();
			const existing = byPath.get(destination);
			if (existing) {
				const owners = [...ownersOf(existing), ...ownersOf(write)];
				return yield* new ForgeError({
					path: write.path,
					message:
						posix.resolve("/", existing.path) === posix.resolve("/", write.path)
							? `${write.path} is written by ${writtenBy(owners)} as two different files.`
							: `${existing.path} and ${write.path} are the same file on a case-insensitive disk, and ${listAnd.format([...new Set(owners)])} write them.`,
				});
			}

			byPath.set(destination, write);
		}

		return [...byPath.values()];
	});

export const assemble = Effect.fn("Planner.assemble")(function* <C>(
	selected: Selected<C>,
	targeted: Targeted,
	rendered: Rendered,
) {
	const { seed, intent, existingManifest, existingLockfile } = selected;
	const { modules, installs } = targeted;
	const { renderedSurfaces, leafFiles } = rendered;
	const writes: ReadonlyArray<PlannedFile> = yield* buildWrites(
		modules,
		renderedSurfaces,
		leafFiles,
	);

	const manifest: Manifest = yield* buildManifest(
		intent.config,
		installs.filter((install) => install.targets.length > 0),
		modules,
	);

	for (const move of seed?.directoryMoves ?? [])
		if (manifest.modules[move.moduleId]?.root !== move.to)
			return yield* Effect.die(
				new Error(`Directory Move Mismatch: ${move.from}`),
			);

	const lockfile: Lockfile = yield* buildLockfile(
		modules,
		renderedSurfaces,
		leafFiles,
	);

	const previousPaths = new Set(
		Object.values(
			previousLockfileAtNextRoots(
				existingLockfile,
				existingManifest.modules,
				manifest.modules,
			).artifacts,
		).map((artifact) => artifact.path),
	);

	const nextPaths = new Set(writes.map((write) => write.path));

	const removals = [...previousPaths].filter((path) => !nextPaths.has(path));
	const catalogPaths = targeted.allEvaluated.flatMap((entry) =>
		entry.contributions.flatMap((item) =>
			item._tag === "CatalogFileContribution" ? [item.path] : [],
		),
	);

	return {
		...(catalogPaths.length ? { catalogPaths } : {}),
		...(seed?.directoryMoves === undefined
			? {}
			: { directoryMoves: seed.directoryMoves }),
		lockfile,
		manifest,
		...(seed?.generatedRemovals === undefined
			? {}
			: { generatedRemovals: seed.generatedRemovals }),
		...(seed?.removalRootRelocations === undefined
			? {}
			: { removalRootRelocations: seed.removalRootRelocations }),
		removals,
		...(seed?.removedRoots === undefined
			? {}
			: { removedRoots: seed.removedRoots }),
		writes,
	} satisfies ProjectPlan;
});
