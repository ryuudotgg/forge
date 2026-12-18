import { posix } from "node:path";
import { Effect, FileSystem } from "effect";
import { targetKey } from "../artifact-id";
import type {
	Contribution,
	FileUpdate,
	LeafTextFileContribution,
	PlannedProject,
	PlannedStarterGroup,
} from "../authoring";
import {
	leafTextFile,
	projectTarget,
	resolveSlotPath,
	surfaceJson,
} from "../authoring";
import {
	type ContributedDependency,
	resolveWorkspaceDependencies,
	type WorkspaceCatalogEntry,
	type WorkspaceDependencies,
} from "../catalog";
import type { ModuleId } from "../config";
import { dependencyFormatFor } from "../environment";
import { ForgeError } from "../errors";
import { catalogNameFor, filePath } from "../operations";
import {
	contributionFailure,
	type EvaluatedDefinition,
	type ManagedModuleRecord,
	type TargetedLeafFile,
} from "../planner-evaluation";
import {
	type RenderBucket,
	type RenderedArtifact,
	Renderer,
	type SurfaceRenderContribution,
} from "../renderer";
import { sortScopedImports } from "../sort/imports";
import { State } from "../state";
import { previousRender, readUserReferences } from "../workspace-references";
import { conflictMessage } from "./messages";
import { checkWorkspaceScope, prerequisites, previousConsumers } from "./scope";
import type { Selected } from "./select";
import { resolveModuleTargets, type Targeted } from "./target";

const resolveLeafPath = Effect.fn("Planner.resolveLeafPath")(function* (
	contribution: LeafTextFileContribution,
	definitionId: string,
	target: RenderBucket,
	byId: ReadonlyMap<ModuleId, ManagedModuleRecord>,
	moduleIdsByKey: ReadonlyMap<string, ModuleId>,
) {
	const leafPath = contribution.path;
	if (typeof leafPath === "string") return leafPath;
	if (target.kind !== "module")
		return yield* new ForgeError({
			message: `The ${leafPath.slot} slot exists only inside a module, so ${definitionId} can't write it to the whole project.`,
		});

	const module = byId.get(target.moduleId);
	if (!module)
		return yield* new ForgeError({
			message:
				contribution.target._tag === "ResolvedModuleTarget"
					? `${contribution.target.moduleRoot}, which ${definitionId} targets for its ${leafPath.slot} slot, isn't in this project.`
					: `The module ${definitionId} targets for its ${leafPath.slot} slot isn't in this project.`,
		});

	const expectedModuleId =
		leafPath.target._tag === "EnsuredModuleTarget"
			? moduleIdsByKey.get(leafPath.target.moduleKey)
			: leafPath.target.moduleId;

	if (expectedModuleId !== target.moduleId)
		return yield* new ForgeError({
			path: module.root,
			message: `${module.root} is the target of ${definitionId}, which writes to the ${leafPath.slot} slot of ${(expectedModuleId === undefined ? undefined : byId.get(expectedModuleId)?.root) ?? leafPath.module}.`,
		});

	return yield* resolveSlotPath(module.config, leafPath).pipe(
		Effect.mapError(
			(error) =>
				new ForgeError({
					path: module.root,
					message: `${module.root} has no ${leafPath.slot} slot for ${definitionId} to write to.`,
					cause: error,
				}),
		),
	);
});

const collectManagedSurfaceInputs = Effect.fn(
	"Planner.collectManagedSurfaceInputs",
)(function* (
	evaluated: ReadonlyArray<EvaluatedDefinition>,
	modules: ReadonlyArray<ManagedModuleRecord>,
	moduleIdsByKey: ReadonlyMap<string, ModuleId>,
) {
	const collected: SurfaceRenderContribution[] = [];
	for (const entry of evaluated)
		for (const contribution of entry.contributions) {
			if (
				contribution._tag !== "ManagedTextSurfaceContribution" &&
				contribution._tag !== "ManagedJsonSurfaceContribution" &&
				contribution._tag !== "ManagedLinesSurfaceContribution" &&
				contribution._tag !== "ManagedDependenciesSurfaceContribution" &&
				contribution._tag !== "ManagedScriptsSurfaceContribution"
			)
				continue;

			const targets = yield* resolveModuleTargets(
				contribution.target,
				entry,
				moduleIdsByKey,
				modules,
			);

			for (const bucket of targets)
				collected.push({
					bucket,
					contribution,
					definitionId: entry.definitionId,
					order: entry.order,
				});
		}

	return collected;
});

const collectLeafFiles = Effect.fn("Planner.collectLeafFiles")(function* (
	evaluated: ReadonlyArray<EvaluatedDefinition>,
	modules: ReadonlyArray<ManagedModuleRecord>,
	moduleIdsByKey: ReadonlyMap<string, ModuleId>,
	required?: ReadonlySet<string>,
) {
	const byId = new Map(modules.map((module) => [module.id, module]));
	const leafFiles = new Map<
		string,
		{
			readonly bucket: RenderBucket;
			readonly content: string;
			readonly definitionIds: ReadonlyArray<string>;
			readonly update?: FileUpdate;
			readonly group?: PlannedStarterGroup;
			readonly generated: boolean;
			readonly mergeKind?: "yaml";
		}
	>();

	for (const entry of evaluated)
		for (const contribution of entry.contributions) {
			if (contribution._tag !== "LeafTextFileContribution") continue;

			const targets = yield* resolveModuleTargets(
				contribution.target,
				entry,
				moduleIdsByKey,
				modules,
			);

			for (const target of targets) {
				const contributionPath = yield* resolveLeafPath(
					contribution,
					entry.definitionId,
					target,
					byId,
					moduleIdsByKey,
				);

				const atTarget = (path: string) =>
					target.kind === "project"
						? path
						: `${byId.get(target.moduleId)?.root ?? ""}/${path}`;

				const relativePath = atTarget(contributionPath);
				const group =
					contribution.group === undefined
						? undefined
						: {
								key: `group:${JSON.stringify([targetKey(target), entry.definitionId, contribution.group.name])}`,
								companion: contribution.group.companion,
								...(contribution.group.entry === undefined
									? {}
									: { entry: atTarget(contribution.group.entry) }),
							};

				const existing = leafFiles.get(relativePath);
				if (existing !== undefined) {
					if (
						required &&
						!required.has(entry.definitionId) &&
						!existing.definitionIds.some((id) => required.has(id))
					)
						continue;

					const sameTarget =
						existing.bucket.kind === "project"
							? target.kind === "project"
							: target.kind === "module" &&
								existing.bucket.moduleId === target.moduleId;

					if (
						sameTarget &&
						existing.content === contribution.content &&
						existing.mergeKind === contribution.mergeKind &&
						existing.update === contribution.update &&
						existing.group?.key === group?.key &&
						existing.group?.companion === group?.companion &&
						existing.group?.entry === group?.entry &&
						existing.definitionIds.includes(entry.definitionId)
					)
						continue;

					return yield* new ForgeError({
						path: relativePath,
						message: conflictMessage(
							relativePath,
							existing.definitionIds,
							entry.definitionId,
						),
					});
				}

				leafFiles.set(relativePath, {
					bucket: target,
					content: contribution.content,
					definitionIds: [entry.definitionId],
					...(contribution.update === undefined
						? {}
						: { update: contribution.update }),
					...(group === undefined ? {} : { group }),
					generated: contribution.generated === true,
					...(contribution.mergeKind === undefined
						? {}
						: { mergeKind: contribution.mergeKind }),
				});
			}
		}

	return [...leafFiles.entries()].map(
		([path, file]): TargetedLeafFile => ({
			bucket: file.bucket,
			content: file.content,
			generators: file.definitionIds,
			path: filePath(path),
			...(file.update === undefined ? {} : { update: file.update }),
			...(file.group === undefined ? {} : { group: file.group }),
			...(file.generated ? { generated: true } : {}),
			...(file.mergeKind === undefined ? {} : { mergeKind: file.mergeKind }),
		}),
	);
});

function trackInputs(
	files: ReadonlyMap<string, string>,
	paths: Set<string>,
	previous: readonly string[],
): ReadonlyMap<string, string> {
	const all = () => {
		for (const path of files.keys()) paths.add(path);
		for (const path of previous) paths.add(path);
		return files;
	};

	return {
		get(path) {
			paths.add(path);
			return files.get(path);
		},
		has(path) {
			paths.add(path);
			return files.has(path);
		},
		get size() {
			return all().size;
		},
		keys: () => all().keys(),
		values: () => all().values(),
		entries: () => all().entries(),
		[Symbol.iterator]: () => all()[Symbol.iterator](),
		forEach(callback, receiver) {
			for (const [path, value] of all())
				callback.call(receiver, value, path, this);
		},
	};
}

const collectDerivedFiles = Effect.fn("Planner.collectDerivedFiles")(function* (
	evaluated: ReadonlyArray<EvaluatedDefinition>,
	modules: ReadonlyArray<ManagedModuleRecord>,
	moduleIdsByKey: ReadonlyMap<string, ModuleId>,
	renderedSurfaces: ReadonlyArray<RenderedArtifact>,
	leafFiles: ReadonlyArray<TargetedLeafFile>,
	scope:
		| {
				only: ReadonlySet<string>;
				previous: readonly string[];
				inputs: Set<string>;
		  }
		| undefined,
) {
	const keysById = new Map([...moduleIdsByKey].map(([key, id]) => [id, key]));

	const project: PlannedProject = {
		files: new Map(
			[...renderedSurfaces, ...leafFiles].map((file) => [
				String(file.path),
				file.content,
			]),
		),
		modules: modules.map((module) => {
			const key = keysById.get(module.id);
			return {
				config: module.config,
				root: module.root,
				...(key === undefined ? {} : { key }),
			};
		}),
	};

	const canonical = (path: string) => posix.normalize(path).replace(/\/+$/, "");

	const claimed = new Map<string, ReadonlyArray<string>>();
	for (const [path, writers] of [
		...renderedSurfaces.map(
			(surface): readonly [string, ReadonlyArray<string>] => [
				canonical(String(surface.path)),
				surface.definitionIds,
			],
		),
		...leafFiles.map((file): readonly [string, ReadonlyArray<string>] => [
			canonical(String(file.path)),
			file.generators,
		]),
	])
		claimed.set(path, [...new Set([...(claimed.get(path) ?? []), ...writers])]);

	const scoped = scope && {
		...project,
		files: trackInputs(project.files, scope.inputs, scope.previous),
	};

	const derived = new Map<string, TargetedLeafFile>();
	for (const entry of evaluated)
		for (const contribution of entry.contributions) {
			if (contribution._tag !== "DerivedTextFileContribution") continue;

			const path = canonical(contribution.path);
			const content = yield* contribution.render(
				scoped && scope?.only.has(entry.definitionId) ? scoped : project,
			);

			const existing = derived.get(path);
			if (
				existing?.generators.includes(entry.definitionId) &&
				existing.content === content &&
				existing.update === contribution.update
			)
				continue;

			const earlier = existing?.generators ?? claimed.get(path);
			if (earlier !== undefined)
				return yield* new ForgeError({
					path,
					message: conflictMessage(path, earlier, entry.definitionId),
				});

			derived.set(path, {
				bucket: { kind: "project" },
				content,
				generators: [entry.definitionId],
				path: filePath(path),
				...(contribution.update === undefined
					? {}
					: { update: contribution.update }),
			});
		}

	if (scope) for (const path of derived.keys()) scope.inputs.delete(path);

	return [...derived.values()];
});

function contributedDependencies(
	staticInputs: readonly SurfaceRenderContribution[],
) {
	return staticInputs.flatMap(
		(input): ReadonlyArray<ContributedDependency> =>
			input.contribution._tag === "ManagedDependenciesSurfaceContribution"
				? input.contribution.dependencies.map((dependency) => ({
						definitionId: input.definitionId,
						dependency,
					}))
				: [],
	);
}

const storedCatalogs = Effect.fn("Planner.storedCatalogs")(function* <C>(
	{ projectRoot, existingLockfile }: Selected<C>,
	evaluated: readonly EvaluatedDefinition[],
) {
	const fs = yield* FileSystem.FileSystem;
	const state = yield* State;
	const catalogs = new Map<string, readonly WorkspaceCatalogEntry[]>();
	for (const { definitionId, contributions } of evaluated)
		for (const contribution of contributions) {
			if (contribution._tag !== "CatalogFileContribution") continue;

			const previous = yield* previousRender(
				fs,
				(hash) => state.readBase(projectRoot, hash),
				projectRoot,
				existingLockfile,
				contribution.path,
			);

			const entries =
				previous === undefined
					? []
					: yield* Effect.try({
							try: () => contribution.read(previous),
							catch: (cause) => contributionFailure(definitionId, cause),
						});

			catalogs.set(contribution.path, entries);
		}

	return catalogs;
});

const expandContributions = Effect.fn("Planner.expandContributions")(function* <
	C,
>(selected: Selected<C>, targeted: Targeted) {
	const { intent, projectRoot, seed, existingLockfile } = selected;
	const { modules, allEvaluated, allModuleIdsByKey } = targeted;
	const fs = yield* FileSystem.FileSystem;
	const state = yield* State;
	const dependencyFormat = dependencyFormatFor(intent.config);
	const staticInputs = yield* collectManagedSurfaceInputs(
		allEvaluated,
		modules,
		allModuleIdsByKey,
	);

	const readBase = (hash: string) => state.readBase(projectRoot, hash);
	const contributed = contributedDependencies(staticInputs);

	const userReferences = yield* readUserReferences(
		fs,
		readBase,
		projectRoot,
		existingLockfile,
		seed?.removedRoots ?? [],
	);

	const workspaceWith = (
		previousCatalog: ReadonlyArray<WorkspaceCatalogEntry>,
	) =>
		resolveWorkspaceDependencies({
			contributed,
			mode: dependencyFormat.catalogs,
			previousCatalog,
			userReferenced: userReferences.names,
			keepPrevious: !userReferences.complete,
		});

	const attempt = <A>(definitionId: string, run: () => A) =>
		Effect.try({
			try: run,
			catch: (cause) => contributionFailure(definitionId, cause),
		});

	const catalogs = yield* storedCatalogs(selected, allEvaluated);
	const consumers = seed?.only ? yield* previousConsumers(selected) : [];
	const verifyWorkspace = Effect.fn("Planner.verifyWorkspace")(function* (
		id: string,
		previous: readonly WorkspaceCatalogEntry[] | undefined,
		workspace: WorkspaceDependencies,
		render: (workspace: WorkspaceDependencies) => unknown,
	) {
		const only = seed?.only;
		if (!only) return;

		const issue = yield* attempt(id, () =>
			checkWorkspaceScope({
				project: selected,
				only,
				workspaceId: id,
				previous: previous ?? [...catalogs.values()].flat(),
				ownsCatalog: previous !== undefined,
				userReferences: userReferences.names,
				next: workspace,
				before: consumers,
				after: contributed.map(({ dependency, definitionId }) => ({
					name: dependency.name,
					owners: [definitionId],
					catalog: catalogNameFor(dependency, dependencyFormat.catalogs),
				})),
				render,
			}),
		);

		if (issue) return yield* issue;
	});

	const expandWorkspace = Effect.fn("Planner.expandWorkspace")(function* (
		definitionId: string,
		contribution: Contribution,
	) {
		switch (contribution._tag) {
			case "CatalogFileContribution": {
				const previousCatalog = catalogs.get(contribution.path) ?? [];
				const workspace = yield* workspaceWith(previousCatalog);
				yield* verifyWorkspace(
					definitionId,
					previousCatalog,
					workspace,
					contribution.render,
				);

				const content = yield* attempt(definitionId, () =>
					contribution.render(workspace),
				);

				return [
					leafTextFile(projectTarget(), contribution.path, content, {
						mergeKind: "yaml",
					}),
				];
			}

			case "WorkspaceJsonContribution": {
				const workspace = yield* workspaceWith([]);
				yield* verifyWorkspace(
					definitionId,
					undefined,
					workspace,
					contribution.derive,
				);

				const value = yield* attempt(definitionId, () =>
					contribution.derive(workspace),
				);

				return [surfaceJson(projectTarget(), contribution.surface, value)];
			}

			default:
				return [contribution];
		}
	});

	yield* workspaceWith([]);

	const expandedEvaluated: ReadonlyArray<EvaluatedDefinition> =
		yield* Effect.forEach(allEvaluated, (entry) =>
			Effect.forEach(entry.contributions, (contribution) =>
				expandWorkspace(entry.definitionId, contribution),
			).pipe(
				Effect.map((contributions) => ({
					...entry,
					contributions: contributions.flat(),
				})),
			),
		);

	return { expandedEvaluated, dependencyFormat };
});

export const render = Effect.fn("Planner.render")(function* <C>(
	selected: Selected<C>,
	targeted: Targeted,
) {
	const { registry } = selected;
	const { modules, allEvaluated, allModuleIdsByKey } = targeted;
	const { expandedEvaluated, dependencyFormat } = yield* expandContributions(
		selected,
		targeted,
	);

	const managedInputs: ReadonlyArray<SurfaceRenderContribution> =
		yield* collectManagedSurfaceInputs(
			expandedEvaluated,
			modules,
			allModuleIdsByKey,
		);

	const importOrder = registry.addons.find(
		(addon) =>
			addon.importOrder !== undefined &&
			allEvaluated.some((entry) => entry.definitionId === addon.id),
	)?.importOrder;

	const ordered = <
		Artifact extends { readonly path: string; readonly content: string },
	>(
		artifacts: ReadonlyArray<Artifact>,
	): ReadonlyArray<Artifact> =>
		importOrder === undefined
			? artifacts
			: artifacts.map((artifact) => ({
					...artifact,
					content: sortScopedImports(
						artifact.path,
						artifact.content,
						importOrder,
					),
				}));

	const renderedSurfaces: ReadonlyArray<RenderedArtifact> = ordered(
		yield* Renderer.render(
			managedInputs,
			modules.map((module) => ({ ...module.config, root: module.root })),
			dependencyFormat,
			registry.frameworks,
		),
	);

	const collectedLeafFiles = ordered(
		yield* collectLeafFiles(
			expandedEvaluated,
			modules,
			allModuleIdsByKey,
			selected.seed?.only
				? prerequisites(selected, selected.seed.only)
				: undefined,
		),
	);

	const inputs = new Set<string>();
	const scope = selected.seed?.only
		? {
				only: selected.seed.only,
				previous: Object.values(selected.existingLockfile.artifacts).map(
					(file) => file.path,
				),
				inputs,
			}
		: undefined;

	const leafFiles: ReadonlyArray<TargetedLeafFile> = [
		...collectedLeafFiles,
		...ordered(
			yield* collectDerivedFiles(
				expandedEvaluated,
				modules,
				allModuleIdsByKey,
				renderedSurfaces,
				collectedLeafFiles,
				scope,
			),
		),
	];

	return { renderedSurfaces, leafFiles, inputs };
});

export type Rendered = Effect.Success<ReturnType<typeof render>>;
