import { posix } from "node:path";
import { Context, Effect, FileSystem, Layer, Result } from "effect";
import type {
	AdapterDefinition,
	AddonDefinition,
	Contribution,
	DefinitionRegistry,
	EnsuredModuleTarget,
	EnsureModuleContribution,
	FileUpdate,
	ModuleTarget,
	PlannedProject,
	PlannedStarterGroup,
	ResolvedModuleTarget,
	SlotPath,
	TargetRef,
	TemplateDefinition,
} from "./authoring";
import {
	isAddonCompatibleWithModule,
	leafTextFile,
	projectTarget,
	resolveSlotPath,
	surfaceJson,
	validateAddonAgainstSelection,
} from "./authoring";
import {
	type ContributedDependency,
	resolveWorkspaceDependencies,
	type WorkspaceCatalogEntry,
} from "./catalog";
import { CommandProbe } from "./command";
import {
	type Config,
	ConfigStore,
	type DiscoveredModule,
	type ModuleId,
	type Slots,
} from "./config";
import { dependencyFormatFor } from "./environment";
import { ForgeError } from "./errors";
import { formatJson } from "./format/json";
import { hashContentHex } from "./hash";
import { textMergeEligible } from "./merge/text";
import { filePath } from "./operations";
import {
	contributionFailure,
	type Definition,
	definitionKey,
	type EvaluatedDefinition,
	evaluateAdapters,
	evaluateDefinitions,
	type ManagedModuleRecord,
	type ModuleTargetingState,
	type SelectedTargets,
	type Selection,
	type TargetedLeafFile,
} from "./planner-evaluation";
import {
	type DirectoryMove,
	moveModules,
	previousLockfileAtNextRoots,
} from "./relocation";
import {
	type RenderBucket,
	type RenderedArtifact,
	Renderer,
	type SurfaceRenderContribution,
} from "./renderer";
import { sortScopedImports } from "./sort/imports";
import { State } from "./state";
import type {
	InstallRecord,
	InstallTarget,
	Lockfile,
	LockfileArtifact,
	Manifest,
	ModuleRecord,
} from "./state-format";
import { previousRender, readUserReferences } from "./workspace-references";

function retargetAdoptedTarget(
	target: TargetRef,
	moduleKey: string,
	module: DiscoveredModule,
): TargetRef {
	if (target._tag !== "EnsuredModuleTarget" || target.moduleKey !== moduleKey)
		return target;

	return {
		_tag: "ResolvedModuleTarget",
		moduleId: module.id,
		moduleRoot: module.root,
	};
}

function retargetAdoptedModuleTarget(
	target: ModuleTarget,
	moduleKey: string,
	module: DiscoveredModule,
): ModuleTarget {
	if (target._tag !== "EnsuredModuleTarget" || target.moduleKey !== moduleKey)
		return target;

	return {
		_tag: "ResolvedModuleTarget",
		moduleId: module.id,
		moduleRoot: module.root,
	};
}

function retargetAdoptedSlotTarget(
	target: EnsuredModuleTarget | ResolvedModuleTarget,
	moduleKey: string,
	module: DiscoveredModule,
): EnsuredModuleTarget | ResolvedModuleTarget {
	if (target._tag !== "EnsuredModuleTarget" || target.moduleKey !== moduleKey)
		return target;

	return {
		_tag: "ResolvedModuleTarget",
		moduleId: module.id,
		moduleRoot: module.root,
	};
}

export function retargetAdoptedContribution(
	contribution: Contribution,
	moduleKey: string,
	module: DiscoveredModule,
	instanceModuleKey: string,
): Contribution {
	switch (contribution._tag) {
		case "EnsureModuleContribution":
			return contribution.moduleKey === moduleKey
				? {
						...contribution,
						moduleKey: instanceModuleKey,
						root: module.root,
						module:
							contribution.module.type === "app" && module.type === "app"
								? {
										...contribution.module,
										role:
											moduleKey === instanceModuleKey ||
											module.root === contribution.root
												? contribution.module.role
												: module.role,
									}
								: contribution.module,
					}
				: contribution;

		case "DerivedTextFileContribution":
			return contribution;

		case "LeafTextFileContribution":
			return {
				...contribution,
				path:
					typeof contribution.path === "string"
						? contribution.path
						: {
								...contribution.path,
								target: retargetAdoptedSlotTarget(
									contribution.path.target,
									moduleKey,
									module,
								),
							},
				target: retargetAdoptedTarget(contribution.target, moduleKey, module),
			};

		case "ManagedDependenciesSurfaceContribution":
		case "ManagedJsonSurfaceContribution":
		case "ManagedLinesSurfaceContribution":
		case "ManagedScriptsSurfaceContribution":
		case "ManagedTextSurfaceContribution":
			return {
				...contribution,
				target: retargetAdoptedTarget(contribution.target, moduleKey, module),
			};

		case "ModuleCapabilitiesContribution":
			return {
				...contribution,
				target: retargetAdoptedModuleTarget(
					contribution.target,
					moduleKey,
					module,
				),
			};

		case "CatalogFileContribution":
		case "WorkspaceJsonContribution":
			return contribution;
	}
}

function isAppEnsure(
	contribution: Contribution,
): contribution is EnsureModuleContribution {
	return (
		contribution._tag === "EnsureModuleContribution" &&
		contribution.module.type === "app"
	);
}

function ensuredPackageName(entry: EvaluatedDefinition, moduleKey: string) {
	for (const contribution of entry.contributions)
		if (
			contribution._tag === "ManagedJsonSurfaceContribution" &&
			contribution.surface === "packageJson" &&
			contribution.target._tag === "EnsuredModuleTarget" &&
			contribution.target.moduleKey === moduleKey &&
			typeof contribution.value.name === "string"
		)
			return contribution.value.name;

	return undefined;
}

function retargetMovedApps(
	entry: EvaluatedDefinition,
	modules: ReadonlyArray<DiscoveredModule>,
): EvaluatedDefinition {
	const ensures = entry.contributions.filter(isAppEnsure);
	const ensuredRoots = new Set(ensures.map((ensure) => ensure.root));

	const candidates = modules.filter(
		(module) =>
			module.type === "app" &&
			module.template.id === entry.definitionId &&
			!ensuredRoots.has(module.root),
	);

	let contributions = entry.contributions;
	for (const ensure of ensures) {
		if (modules.some((module) => module.root === ensure.root)) continue;

		const packageName = ensuredPackageName(entry, ensure.moduleKey);
		const moved = candidates.filter(
			(module) =>
				module.template.version === ensure.module.template.version &&
				((packageName !== undefined && module.packageName === packageName) ||
					(ensure.module.type === "app" &&
						ensure.module.role === "primary" &&
						module.type === "app" &&
						module.role === "primary")),
		);

		const [module] = moved;
		if (module === undefined || moved.length !== 1) continue;

		contributions = contributions.map((contribution) =>
			retargetAdoptedContribution(
				contribution,
				ensure.moduleKey,
				module,
				ensure.moduleKey,
			),
		);
	}

	return { ...entry, contributions };
}

function contributionTargets(
	contribution: Contribution,
): ReadonlyArray<TargetRef> {
	switch (contribution._tag) {
		case "EnsureModuleContribution":
		case "DerivedTextFileContribution":
			return [];

		case "LeafTextFileContribution":
			return typeof contribution.path === "string"
				? [contribution.target]
				: [contribution.target, contribution.path.target];

		case "ManagedDependenciesSurfaceContribution":
		case "ManagedJsonSurfaceContribution":
		case "ManagedLinesSurfaceContribution":
		case "ManagedScriptsSurfaceContribution":
		case "ManagedTextSurfaceContribution":
		case "ModuleCapabilitiesContribution":
			return [contribution.target];

		case "CatalogFileContribution":
		case "WorkspaceJsonContribution":
			return [];
	}
}

interface UnresolvedTemplateInstances {
	readonly keys: ReadonlySet<string>;
	readonly templateIds: ReadonlySet<string>;
}

function unresolvedTemplateInstances<ConfigValue>(
	evaluated: ReadonlyArray<EvaluatedDefinition>,
	registry: DefinitionRegistry<ConfigValue>,
	moduleIdsByKey: ReadonlyMap<string, ModuleId>,
	discovered: ReadonlyArray<DiscoveredModule>,
	additions: ReadonlyArray<TemplateAddition>,
): UnresolvedTemplateInstances {
	const templateIds = new Set(
		registry.templates.map((template) => template.id),
	);

	const discoveredIds = new Set<ModuleId>(
		discovered.map((module) => module.id),
	);

	const additionRoots = new Set(additions.map((addition) => addition.root));
	const ensures = evaluated.flatMap((entry) =>
		entry.contributions.flatMap((contribution) =>
			contribution._tag === "EnsureModuleContribution"
				? [{ contribution, definitionId: entry.definitionId }]
				: [],
		),
	);

	const resolvedKeys = new Set(
		ensures
			.filter(({ contribution, definitionId }) => {
				const moduleId = moduleIdsByKey.get(contribution.moduleKey);
				return (
					!templateIds.has(definitionId) ||
					additionRoots.has(contribution.root) ||
					(moduleId !== undefined && discoveredIds.has(moduleId))
				);
			})
			.map(({ contribution }) => contribution.moduleKey),
	);

	const unresolved = ensures.filter(
		({ contribution }) => !resolvedKeys.has(contribution.moduleKey),
	);

	const resolvedTemplateIds = new Set(
		ensures
			.filter(({ contribution }) => resolvedKeys.has(contribution.moduleKey))
			.map(({ definitionId }) => definitionId),
	);

	return {
		keys: new Set(unresolved.map(({ contribution }) => contribution.moduleKey)),
		templateIds: new Set(
			unresolved
				.map(({ definitionId }) => definitionId)
				.filter((definitionId) => !resolvedTemplateIds.has(definitionId)),
		),
	};
}

function withoutUnresolvedInstances(
	evaluated: ReadonlyArray<EvaluatedDefinition>,
	unresolved: UnresolvedTemplateInstances,
): ReadonlyArray<EvaluatedDefinition> {
	const targetsUnresolved = (target: TargetRef) =>
		(target._tag === "EnsuredModuleTarget" &&
			unresolved.keys.has(target.moduleKey)) ||
		(target._tag === "TemplateModuleTarget" &&
			[...unresolved.templateIds].some((templateId) =>
				templateMatchesId(target.template.id, templateId),
			));

	return evaluated.map((entry) => ({
		...entry,
		contributions: entry.contributions.filter((contribution) =>
			contribution._tag === "EnsureModuleContribution"
				? !unresolved.keys.has(contribution.moduleKey)
				: !contributionTargets(contribution).some(targetsUnresolved),
		),
	}));
}

function expandAdoptedTemplateEvaluations<ConfigValue>(
	evaluated: ReadonlyArray<EvaluatedDefinition>,
	registry: DefinitionRegistry<ConfigValue>,
	modules: ReadonlyArray<DiscoveredModule>,
): ReadonlyArray<EvaluatedDefinition> {
	if (modules.length === 0) return evaluated;

	const templateIds = new Set(
		registry.templates.map((template) => template.id),
	);

	const hasPrimaryInstance = evaluated.some((entry) =>
		entry.contributions.some(
			(contribution) =>
				isAppEnsure(contribution) &&
				contribution.module.type === "app" &&
				contribution.module.role === "primary",
		),
	);

	return evaluated.flatMap((entry) => {
		if (!templateIds.has(entry.definitionId)) return [entry];

		if (
			hasPrimaryInstance ||
			entry.contributions.filter(isAppEnsure).length > 1
		)
			return [retargetMovedApps(entry, modules)];

		const ensured = entry.contributions.find(
			(contribution) => contribution._tag === "EnsureModuleContribution",
		);

		if (ensured?.module.type !== "app") return [entry];

		const matchingModules = modules
			.filter(
				(module) =>
					module.type === "app" &&
					module.template.id === entry.definitionId &&
					module.template.version === ensured.module.template.version,
			)
			.sort(
				(left, right) =>
					Number(right.type === "app" && right.role === "primary") -
						Number(left.type === "app" && left.role === "primary") ||
					Number(right.root === ensured.root) -
						Number(left.root === ensured.root),
			);

		if (matchingModules.length === 0) return [entry];

		return matchingModules.map((module, index) => ({
			...entry,
			contributions: entry.contributions.map((contribution) =>
				retargetAdoptedContribution(
					contribution,
					ensured.moduleKey,
					module,
					index === 0 ? ensured.moduleKey : `${ensured.moduleKey}:${module.id}`,
				),
			),
		}));
	});
}

function withModuleId(
	config: EnsureModuleContribution["module"],
	id: ModuleId,
): Config {
	if (config.type === "app") return { ...config, id };
	return { ...config, id };
}

interface PlanIntentCreate<ConfigValue> {
	readonly _tag: "Create";
	readonly commandVersions: Readonly<Record<string, string>>;
	readonly config: ConfigValue;
}

interface PlanIntentInstalled<ConfigValue> {
	readonly _tag: "Installed";
	readonly commandVersions: Readonly<Record<string, string>>;
	readonly config: ConfigValue;
	readonly installs: ReadonlyArray<InstallRecord>;
}

type PlanIntent<ConfigValue> =
	| PlanIntentCreate<ConfigValue>
	| PlanIntentInstalled<ConfigValue>;

export interface PlannedFile {
	readonly artifactId: string;
	readonly content: string;
	readonly definitionIds: ReadonlyArray<string>;
	readonly kind: "file" | "surface";
	readonly path: string;
	readonly update?: FileUpdate;
	readonly group?: PlannedStarterGroup;
	readonly target: RenderBucket;
	readonly targetKey: string;
}

export interface ProjectPlan {
	readonly directoryMoves?: ReadonlyArray<DirectoryMove>;
	readonly generatedRemovals?: ReadonlyArray<string>;
	readonly lockfile: Lockfile;
	readonly manifest: Manifest;
	readonly removalRootRelocations?: Readonly<Record<string, string>>;
	readonly removals: ReadonlyArray<string>;
	readonly removedRoots?: ReadonlyArray<string>;
	readonly writes: ReadonlyArray<PlannedFile>;
}

interface TemplateAddition {
	readonly framework: string;
	readonly root: string;
}

export interface InstalledPlanningSeed {
	readonly directoryMoves?: ReadonlyArray<DirectoryMove>;
	readonly generatedRemovals?: ProjectPlan["generatedRemovals"];
	readonly additions?: ReadonlyArray<TemplateAddition>;
	readonly modules: ReadonlyArray<DiscoveredModule>;
	readonly records: Manifest["modules"];
	readonly removalRootRelocations?: ProjectPlan["removalRootRelocations"];
	readonly removedRoots?: ProjectPlan["removedRoots"];
}

function templateMatchesId(templateId: string, moduleTemplateId: string) {
	return templateId === moduleTemplateId;
}

function sameModuleIdentity(
	config: Config,
	ensured: EnsureModuleContribution["module"],
) {
	if (
		config.template.id !== ensured.template.id ||
		config.template.version !== ensured.template.version
	)
		return false;

	if (config.type === "app" && ensured.type === "app")
		return config.framework === ensured.framework;

	if (config.type === "package" && ensured.type === "package")
		return config.packageType === ensured.packageType;

	return false;
}

function findAdoptableModule(
	modules: Iterable<ManagedModuleRecord>,
	ensuredIds: ReadonlySet<ModuleId>,
	staticRoots: ReadonlySet<string>,
	contribution: EnsureModuleContribution,
	definitionId: string,
) {
	const candidates = [...modules].filter(
		(module) =>
			!ensuredIds.has(module.id) &&
			!staticRoots.has(module.root) &&
			module.definitionIds.includes(definitionId) &&
			sameModuleIdentity(module.config, contribution.module),
	);

	return candidates.length === 1 ? candidates[0] : undefined;
}

function rebaseSlots(ensured: Slots, onDisk: Slots): Slots {
	return Object.fromEntries(
		Object.entries(ensured).map(([slot, path]) => [slot, onDisk[slot] ?? path]),
	);
}

function cloneModule(
	module: DiscoveredModule,
	record?: ModuleRecord,
): ManagedModuleRecord {
	return {
		config:
			module.type === "app"
				? {
						id: module.id,
						type: "app",
						framework: module.framework,
						...(module.role === undefined ? {} : { role: module.role }),
						template: module.template,
						slots: { ...module.slots },
					}
				: {
						id: module.id,
						type: "package",
						packageType: module.packageType,
						template: module.template,
						capabilities: [...(module.capabilities ?? [])],
						slots: { ...module.slots },
					},
		definitionIds: [...(record?.definitionIds ?? [])],
		id: module.id,
		root: module.root,
	};
}

const listAnd = new Intl.ListFormat("en", {
	style: "long",
	type: "conjunction",
});

function moduleKind(config: { readonly type: "app" | "package" }) {
	return config.type === "app" ? "an app" : "a package";
}

function declaredBy(definitionIds: ReadonlyArray<string>) {
	return definitionIds.length === 0
		? "this project"
		: listAnd.format(definitionIds);
}

function conflictMessage(
	path: string,
	earlier: ReadonlyArray<string>,
	definitionId: string,
) {
	return earlier.length === 1 && earlier[0] === definitionId
		? `${path} is written twice by ${definitionId}, in two different ways.`
		: `${path} is written by ${writtenBy([...earlier, definitionId])}.`;
}

function writtenBy(definitionIds: ReadonlyArray<string>) {
	const unique = [...new Set(definitionIds)];
	return unique.length === 2
		? `both ${listAnd.format(unique)}`
		: listAnd.format(unique);
}

function mergeEnsuredModule(
	existing: ManagedModuleRecord | undefined,
	ensured: EnsureModuleContribution,
	moduleId: ModuleId,
	definitionId: string,
	alreadyEnsured: boolean,
	onDiskSlots: Slots,
): Effect.Effect<ManagedModuleRecord, ForgeError> {
	const nextConfig = ensured.module;
	if (!existing)
		return Effect.succeed({
			config: withModuleId(nextConfig, moduleId),
			definitionIds: [definitionId],
			id: moduleId,
			root: ensured.root,
		});

	if (existing.config.type !== nextConfig.type)
		return Effect.fail(
			new ForgeError({
				path: ensured.root,
				message: `${ensured.root} is ${moduleKind(existing.config)} for ${declaredBy(existing.definitionIds)}, but ${definitionId} declares it as ${moduleKind(nextConfig)}.`,
			}),
		);

	if (existing.config.type === "app" && nextConfig.type === "app") {
		if (
			existing.config.framework !== nextConfig.framework ||
			existing.config.template.id !== nextConfig.template.id ||
			existing.config.template.version !== nextConfig.template.version
		)
			return Effect.fail(
				new ForgeError({
					path: ensured.root,
					message: `${ensured.root} is declared by ${declaredBy(existing.definitionIds)} and by ${definitionId} with a different framework or template.`,
				}),
			);

		return Effect.succeed({
			config: {
				...nextConfig,
				id: existing.id,
				slots: alreadyEnsured
					? {
							...rebaseSlots(nextConfig.slots, onDiskSlots),
							...existing.config.slots,
						}
					: rebaseSlots(nextConfig.slots, onDiskSlots),
				type: "app",
			},
			definitionIds: alreadyEnsured
				? [...new Set([...existing.definitionIds, definitionId])]
				: [definitionId],
			id: existing.id,
			root: existing.root,
		});
	}

	if (existing.config.type === "package" && nextConfig.type === "package") {
		if (
			existing.config.packageType !== nextConfig.packageType ||
			existing.config.template.id !== nextConfig.template.id ||
			existing.config.template.version !== nextConfig.template.version
		)
			return Effect.fail(
				new ForgeError({
					path: ensured.root,
					message: `${ensured.root} is declared by ${declaredBy(existing.definitionIds)} and by ${definitionId} with a different package type or template.`,
				}),
			);

		return Effect.succeed({
			config: {
				...nextConfig,
				capabilities: alreadyEnsured
					? [
							...new Set([
								...(nextConfig.capabilities ?? []),
								...(existing.config.capabilities ?? []),
							]),
						]
					: [...(nextConfig.capabilities ?? [])],
				id: existing.id,
				slots: alreadyEnsured
					? {
							...rebaseSlots(nextConfig.slots, onDiskSlots),
							...existing.config.slots,
						}
					: rebaseSlots(nextConfig.slots, onDiskSlots),
				type: "package",
			},
			definitionIds: alreadyEnsured
				? [...new Set([...existing.definitionIds, definitionId])]
				: [definitionId],
			id: existing.id,
			root: existing.root,
		});
	}

	return Effect.fail(
		new ForgeError({
			path: ensured.root,
			message: `${ensured.root} is declared by ${declaredBy(existing.definitionIds)} and by ${definitionId} in ways Forge can't merge.`,
		}),
	);
}

function isSlotPath(path: string | SlotPath): path is SlotPath {
	return typeof path !== "string";
}

function isProjectTarget(target: InstallTarget) {
	return target.kind === "project";
}

function installTargetKey(target: InstallTarget) {
	return isProjectTarget(target) ? "project" : `module:${target.moduleId}`;
}

function buildTargetCandidates<ConfigValue>(
	addon: AddonDefinition<ConfigValue>,
	config: ConfigValue,
	modules: ReadonlyArray<ManagedModuleRecord>,
	frameworks: DefinitionRegistry<ConfigValue>["frameworks"],
	adapters: ReadonlyArray<AdapterDefinition<ConfigValue>>,
): ReadonlyArray<InstallTarget> {
	const hasAdapters = adapters.some((adapter) => adapter.addon === addon.id);
	if (!addon.compatibility && !hasAdapters) return [{ kind: "project" }];

	const compatibleModules = modules
		.filter(
			(module) =>
				(addon.target?.(config, module.config) ?? true) &&
				isAddonCompatibleWithModule(addon, module.config, frameworks, adapters),
		)
		.sort(
			(left, right) =>
				Number(right.config.type === "app" && right.config.role === "primary") -
				Number(left.config.type === "app" && left.config.role === "primary"),
		)
		.map(
			(module): InstallTarget => ({
				kind: "module",
				moduleId: module.id,
			}),
		);

	if (addon.targetMode === "single")
		return compatibleModules[0] ? [compatibleModules[0]] : [];

	return compatibleModules;
}

function mergeInstallRecords(installs: ReadonlyArray<InstallRecord>) {
	const records = new Map<string, InstallTarget[]>();
	for (const install of installs) {
		const targets = [...(records.get(install.definitionId) ?? [])];
		for (const target of install.targets) {
			const key = installTargetKey(target);
			if (targets.some((entry) => installTargetKey(entry) === key)) continue;
			targets.push(target);
		}

		records.set(install.definitionId, targets);
	}

	return [...records.entries()].map(([definitionId, targets]) => ({
		definitionId,
		targets,
	}));
}

const makePlanner = Effect.gen(function* () {
	const commandProbe = yield* CommandProbe;
	const configStore = yield* ConfigStore;
	const renderer = yield* Renderer;
	const state = yield* State;
	const fs = yield* FileSystem.FileSystem;

	const resolveCreateSelection = <ConfigValue>(
		config: ConfigValue,
		registry: DefinitionRegistry<ConfigValue>,
	): Effect.Effect<Selection<ConfigValue>, ForgeError> => {
		const templates = registry.templates.filter((entry) => entry.when(config));
		const templatesByCategory = new Map<
			string,
			Map<string, TemplateDefinition<ConfigValue>[]>
		>();

		for (const template of templates) {
			const category =
				templatesByCategory.get(template.category) ??
				new Map<string, TemplateDefinition<ConfigValue>[]>();

			const matchingTemplates = category.get(template.framework) ?? [];
			matchingTemplates.push(template);
			category.set(template.framework, matchingTemplates);
			templatesByCategory.set(template.category, category);
		}

		for (const [category, frameworks] of templatesByCategory)
			for (const [framework, matchingTemplates] of frameworks)
				if (matchingTemplates.length > 1)
					return Effect.fail(
						new ForgeError({
							message: `Only one ${category} template can build ${framework}, but ${listAnd.format(matchingTemplates.map((template) => template.id))} are all selected.`,
						}),
					);

		const directAddons = registry.addons.filter((entry) => entry.when(config));
		return Effect.succeed({
			directAddons,
			templates,
		});
	};

	const validateAddonAgainstTemplates = <ConfigValue>(
		addon: AddonDefinition<ConfigValue>,
		templates: ReadonlyArray<TemplateDefinition<ConfigValue>>,
		registry: DefinitionRegistry<ConfigValue>,
	): Effect.Effect<void, ForgeError> =>
		Effect.gen(function* () {
			let firstFailure: ForgeError | undefined;
			for (const template of templates) {
				const framework = registry.frameworks.find(
					(entry) => entry.id === template.framework,
				);

				const result = yield* Effect.result(
					validateAddonAgainstSelection(
						addon,
						framework,
						template,
						registry.adapters,
					),
				);

				if (Result.isSuccess(result)) return;

				firstFailure ??= result.failure;
			}

			if (firstFailure) return yield* firstFailure;
			return yield* validateAddonAgainstSelection(
				addon,
				undefined,
				undefined,
				registry.adapters,
			);
		});

	const resolveDependencies = <ConfigValue>(
		config: ConfigValue,
		registry: DefinitionRegistry<ConfigValue>,
		templates: ReadonlyArray<TemplateDefinition<ConfigValue>>,
		addons: ReadonlyArray<AddonDefinition<ConfigValue>>,
	): Effect.Effect<ReadonlyArray<Definition<ConfigValue>>, ForgeError> =>
		Effect.gen(function* () {
			const templateById = new Map(
				registry.templates.map((template) => [template.id, template]),
			);

			const addonById = new Map(
				registry.addons.map((addon) => [addon.id, addon]),
			);

			const resolved = new Map<string, Definition<ConfigValue>>();

			const visit = (
				definition: Definition<ConfigValue>,
			): Effect.Effect<void, ForgeError> =>
				Effect.gen(function* () {
					const key = definitionKey(definition);
					if (resolved.has(key)) return;

					resolved.set(key, definition);

					const dependencyDefinitions: Definition<ConfigValue>[] = [];
					for (const dependency of definition.dependencies) {
						const dependencyDefinition =
							dependency.type === "template"
								? templateById.get(dependency.id)
								: addonById.get(dependency.id);

						if (!dependencyDefinition)
							return yield* new ForgeError({
								message: `This version of Forge doesn't have ${dependency.id}, which ${definition.id} depends on.`,
							});

						dependencyDefinitions.push(dependencyDefinition);
					}

					for (const dependencyDefinition of dependencyDefinitions) {
						if (dependencyDefinition.when(config)) {
							yield* visit(dependencyDefinition);
							continue;
						}

						const hasActiveAlternative = dependencyDefinitions.some(
							(alternative) =>
								alternative !== dependencyDefinition &&
								alternative._tag === dependencyDefinition._tag &&
								alternative.category === dependencyDefinition.category &&
								alternative.when(config),
						);

						if (!hasActiveAlternative)
							return yield* new ForgeError({
								message: `This project's choices leave out ${dependencyDefinition.id}, which ${definition.id} needs.`,
							});
					}
				});

			for (const template of templates) yield* visit(template);
			for (const addon of addons) yield* visit(addon);

			return [...resolved.values()];
		});

	const mergeEnsures = Effect.fn("Planner.mergeEnsures")(function* (
		initialModules: ReadonlyArray<ManagedModuleRecord>,
		evaluated: ReadonlyArray<EvaluatedDefinition>,
		initialModuleIdsByKey: ReadonlyMap<string, ModuleId>,
		initialEnsuredIds: ReadonlySet<ModuleId>,
		onDiskSlots: ReadonlyMap<ModuleId, Slots>,
	) {
		const byRoot = new Map(
			initialModules.map((module) => [module.root, module]),
		);

		const byId = new Map(initialModules.map((module) => [module.id, module]));
		const byKey = new Map(initialModuleIdsByKey);

		const usedIds = new Set(initialModules.map((module) => module.id));
		const ensuredIds = new Set(initialEnsuredIds);

		const staticRoots = new Set(
			evaluated.flatMap((entry) =>
				entry.contributions.flatMap((contribution) =>
					contribution._tag === "EnsureModuleContribution"
						? [contribution.root]
						: [],
				),
			),
		);

		for (const entry of evaluated)
			for (const contribution of entry.contributions)
				if (contribution._tag === "EnsureModuleContribution") {
					const direct = byRoot.get(contribution.root);
					const keyedId = byKey.get(contribution.moduleKey);
					const keyed = keyedId ? byId.get(keyedId) : undefined;
					if (direct && keyed && direct.id !== keyed.id)
						return yield* new ForgeError({
							path: contribution.root,
							message: `${direct.root} and ${keyed.root} both claim the ${contribution.moduleKey} module that ${entry.definitionId} declares.`,
						});

					const existing =
						direct ??
						keyed ??
						findAdoptableModule(
							byRoot.values(),
							ensuredIds,
							staticRoots,
							contribution,
							entry.definitionId,
						);

					const moduleId = existing
						? existing.id
						: yield* configStore.generateId(usedIds);

					usedIds.add(moduleId);
					const merged = yield* mergeEnsuredModule(
						existing,
						contribution,
						moduleId,
						entry.definitionId,
						ensuredIds.has(moduleId),
						onDiskSlots.get(moduleId) ?? {},
					);

					if (existing && !direct) byRoot.delete(existing.root);

					byRoot.set(contribution.root, merged);
					byId.set(merged.id, merged);
					byKey.set(contribution.moduleKey, merged.id);
					ensuredIds.add(merged.id);
				}

		return {
			ensuredIds,
			moduleIdsByKey: byKey,
			modules: [...byRoot.values()],
			onDiskSlots,
		} satisfies ModuleTargetingState;
	});

	const collectModules = Effect.fn("Planner.collectModules")(function* (
		discovered: ReadonlyArray<DiscoveredModule>,
		existingModules: Manifest["modules"],
		evaluated: ReadonlyArray<EvaluatedDefinition>,
	) {
		const activeDefinitionIds = new Set(
			evaluated.map((entry) => entry.definitionId),
		);

		const previousOrder = new Map(
			Object.keys(existingModules).map((id, index) => [id, index]),
		);

		const orderedDiscovered = [...discovered].sort(
			(left, right) =>
				(previousOrder.get(left.id) ?? previousOrder.size) -
				(previousOrder.get(right.id) ?? previousOrder.size),
		);

		const initialModules = orderedDiscovered.flatMap((module) => {
			const existing = existingModules[module.id];
			const definitionIds = existing?.definitionIds ?? [];
			const keepDiscovered =
				definitionIds.length === 0 ||
				definitionIds.some((definitionId) =>
					activeDefinitionIds.has(definitionId),
				);

			return keepDiscovered ? [cloneModule(module, existing)] : [];
		});

		const onDiskSlots = new Map<ModuleId, Slots>(
			discovered.map((module) => [module.id, module.slots]),
		);

		return yield* mergeEnsures(
			initialModules,
			evaluated,
			new Map(),
			new Set(),
			onDiskSlots,
		);
	});

	const applyAdapterEnsures = Effect.fn("Planner.applyAdapterEnsures")(
		function* (
			evaluated: ReadonlyArray<EvaluatedDefinition>,
			modules: ReadonlyArray<ManagedModuleRecord>,
			moduleIdsByKey: ReadonlyMap<string, ModuleId>,
			ensuredIds: ReadonlySet<ModuleId>,
			onDiskSlots: ReadonlyMap<ModuleId, Slots>,
		) {
			return yield* mergeEnsures(
				modules,
				evaluated,
				moduleIdsByKey,
				ensuredIds,
				onDiskSlots,
			);
		},
	);

	const resolveModuleTargets = (
		target: TargetRef,
		evaluation: EvaluatedDefinition,
		moduleIdsByKey: ReadonlyMap<string, ModuleId>,
		modules: ReadonlyArray<ManagedModuleRecord>,
	): Effect.Effect<ReadonlyArray<RenderBucket>, ForgeError> => {
		switch (target._tag) {
			case "ProjectTarget":
				return Effect.succeed([{ kind: "project" }]);

			case "EnsuredModuleTarget": {
				const moduleId = moduleIdsByKey.get(target.moduleKey);
				if (!moduleId)
					return Effect.fail(
						new ForgeError({
							message: `No addon in this project declares the ${target.moduleKey} module that ${evaluation.definitionId} writes to.`,
						}),
					);

				return Effect.succeed([{ kind: "module", moduleId }]);
			}

			case "ResolvedModuleTarget":
				return Effect.succeed([{ kind: "module", moduleId: target.moduleId }]);

			case "TemplateModuleTarget": {
				const matches = modules
					.filter(
						(module) =>
							templateMatchesId(
								target.template.id,
								module.config.template.id,
							) && module.config.template.version === target.template.version,
					)
					.map(
						(module): InstallTarget => ({
							kind: "module",
							moduleId: module.id,
						}),
					);

				if (matches.length === 0)
					return Effect.fail(
						new ForgeError({
							message: `This project has no ${target.template.id} module for ${evaluation.definitionId} to write to.`,
						}),
					);

				return Effect.succeed(matches);
			}
		}
	};

	const applyModuleCapabilities = Effect.fn("Planner.applyModuleCapabilities")(
		function* (
			evaluated: ReadonlyArray<EvaluatedDefinition>,
			modules: ReadonlyArray<ManagedModuleRecord>,
			moduleIdsByKey: ReadonlyMap<string, ModuleId>,
		) {
			const byId = new Map(modules.map((module) => [module.id, module]));
			for (const entry of evaluated)
				for (const contribution of entry.contributions)
					if (contribution._tag === "ModuleCapabilitiesContribution") {
						const targets = yield* resolveModuleTargets(
							contribution.target,
							entry,
							moduleIdsByKey,
							modules,
						);

						for (const target of targets) {
							if (target.kind !== "module") continue;

							const module = byId.get(target.moduleId);
							if (module?.config.type !== "package") continue;

							module.config = {
								...module.config,
								capabilities: [
									...new Set([
										...(module.config.capabilities ?? []),
										...contribution.capabilities,
									]),
								],
							};
						}
					}

			return [...byId.values()];
		},
	);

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
					const leafPath = contribution.path;
					const contributionPath = isSlotPath(leafPath)
						? yield* Effect.gen(function* () {
								if (target.kind !== "module")
									return yield* new ForgeError({
										message: `The ${leafPath.slot} slot exists only inside a module, so ${entry.definitionId} can't write it to the whole project.`,
									});

								const module = byId.get(target.moduleId);
								if (!module)
									return yield* new ForgeError({
										message:
											contribution.target._tag === "ResolvedModuleTarget"
												? `${contribution.target.moduleRoot}, which ${entry.definitionId} targets for its ${leafPath.slot} slot, isn't in this project.`
												: `The module ${entry.definitionId} targets for its ${leafPath.slot} slot isn't in this project.`,
									});

								const expectedModuleId =
									leafPath.target._tag === "EnsuredModuleTarget"
										? moduleIdsByKey.get(leafPath.target.moduleKey)
										: leafPath.target.moduleId;

								if (expectedModuleId !== target.moduleId)
									return yield* new ForgeError({
										path: module.root,
										message: `${module.root} is the target of ${entry.definitionId}, which writes to the ${leafPath.slot} slot of ${(expectedModuleId === undefined ? undefined : byId.get(expectedModuleId)?.root) ?? leafPath.module}.`,
									});

								return yield* resolveSlotPath(module.config, leafPath).pipe(
									Effect.mapError(
										(error) =>
											new ForgeError({
												path: module.root,
												message: `${module.root} has no ${leafPath.slot} slot for ${entry.definitionId} to write to.`,
												cause: error,
											}),
									),
								);
							})
						: leafPath;

					const relativePath =
						target.kind === "project"
							? contributionPath
							: `${byId.get(target.moduleId)?.root ?? ""}/${contributionPath}`;

					const bucketKey =
						target.kind === "project" ? "project" : `module:${target.moduleId}`;

					const group =
						contribution.group === undefined
							? undefined
							: {
									key: `group:${JSON.stringify([bucketKey, entry.definitionId, contribution.group.name])}`,
									companion: contribution.group.companion,
								};

					const existing = leafFiles.get(relativePath);
					if (existing !== undefined) {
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

	const collectDerivedFiles = Effect.fn("Planner.collectDerivedFiles")(
		function* (
			evaluated: ReadonlyArray<EvaluatedDefinition>,
			modules: ReadonlyArray<ManagedModuleRecord>,
			moduleIdsByKey: ReadonlyMap<string, ModuleId>,
			renderedSurfaces: ReadonlyArray<RenderedArtifact>,
			leafFiles: ReadonlyArray<TargetedLeafFile>,
		) {
			const keysById = new Map(
				[...moduleIdsByKey].map(([key, id]) => [id, key]),
			);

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

			const canonical = (path: string) =>
				posix.normalize(path).replace(/\/+$/, "");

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
				claimed.set(path, [
					...new Set([...(claimed.get(path) ?? []), ...writers]),
				]);

			const derived = new Map<string, TargetedLeafFile>();
			for (const entry of evaluated)
				for (const contribution of entry.contributions) {
					if (contribution._tag !== "DerivedTextFileContribution") continue;

					const path = canonical(contribution.path);
					const content = yield* contribution.render(project);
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

			return [...derived.values()];
		},
	);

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

	const hashString = Effect.fn("Planner.hashString")(function* (
		content: string,
	) {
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
			const targetKey =
				artifact.bucket.kind === "project"
					? "project"
					: `module:${artifact.bucket.moduleId}`;

			artifacts[`${targetKey}:surface:${artifact.key}`] = {
				...(mergeKind === undefined
					? {}
					: {
							base: {
								hash,
								mergeKind,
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

			const path = `${module.root}/forge.json`;
			artifacts[`module:${module.id}:file:${path}`] = {
				definitionIds: [...module.definitionIds],
				hash,
				kind: "file",
				path,
			};
		}

		for (const file of leafFiles) {
			const hash = yield* hashString(file.content);
			const path = String(file.path);
			const targetKey =
				file.bucket.kind === "project"
					? "project"
					: `module:${file.bucket.moduleId}`;

			const mergeKind =
				file.mergeKind ??
				(textMergeEligible({
					generated: file.generated,
					path,
					update: file.update,
				})
					? "text"
					: undefined);

			artifacts[`${targetKey}:file:${path}`] = {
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
					artifactId: `module:${module.id}:file:${module.root}/forge.json`,
					content: formatJson(module.config, { compact: true }),
					definitionIds: [module.config.template.id],
					kind: "file",
					path: `${module.root}/forge.json`,
					target: { kind: "module", moduleId: module.id },
					targetKey: `${module.id}:forge.json`,
				});

			for (const artifact of renderedSurfaces)
				writes.push({
					artifactId:
						artifact.bucket.kind === "project"
							? `project:surface:${artifact.key}`
							: `module:${artifact.bucket.moduleId}:surface:${artifact.key}`,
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
					artifactId:
						file.bucket.kind === "project"
							? `project:file:${String(file.path)}`
							: `module:${file.bucket.moduleId}:file:${String(file.path)}`,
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
					`module:${module.id}:file:${module.root}/forge.json`,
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
							posix.resolve("/", existing.path) ===
							posix.resolve("/", write.path)
								? `${write.path} is written by ${writtenBy(owners)} as two different files.`
								: `${existing.path} and ${write.path} are the same file on a case-insensitive disk, and ${listAnd.format([...new Set(owners)])} write them.`,
					});
				}

				byPath.set(destination, write);
			}

			return [...byPath.values()];
		});

	const plan = Effect.fn("Planner.plan")(function* <
		Input extends Record<string, unknown>,
		ConfigValue extends Input,
	>(
		projectRoot: string,
		registry: DefinitionRegistry<ConfigValue, Input>,
		intent: PlanIntent<Input>,
		seed?: InstalledPlanningSeed,
	) {
		const config = registry.resolveConfig(intent.config);

		const discovered = moveModules(
			seed === undefined
				? yield* configStore.discover(projectRoot)
				: seed.modules,
			seed?.directoryMoves ?? [],
		);

		const existingManifest = yield* state.readManifestOrDefault(projectRoot);
		const existingLockfile = yield* state.readLockfile(projectRoot);

		const selection: Selection<ConfigValue> =
			intent._tag === "Create"
				? yield* resolveCreateSelection(config, registry)
				: {
						directAddons: registry.addons.filter((addon) =>
							intent.installs.some(
								(install) => install.definitionId === addon.id,
							),
						),
						templates: registry.templates.filter(
							(template) =>
								(template.when(config) &&
									(seed?.additions ?? []).some(
										(addition) => addition.framework === template.framework,
									)) ||
								discovered.some(
									(module) =>
										module.type === "app" &&
										module.framework === template.framework &&
										templateMatchesId(template.id, module.template.id) &&
										module.template.version === template.version,
								),
						),
					};

		if (intent._tag === "Create")
			for (const addon of selection.directAddons)
				yield* validateAddonAgainstTemplates(
					addon,
					selection.templates,
					registry,
				);
		else
			for (const addon of selection.directAddons) {
				const targets = intent.installs
					.filter((install) => install.definitionId === addon.id)
					.flatMap((install) => install.targets);

				for (const target of targets) {
					if (target.kind !== "module") continue;

					const module = discovered.find(
						(entry) => entry.id === target.moduleId,
					);

					if (module?.type !== "app") continue;

					const framework = registry.frameworks.find(
						(entry) => entry.id === module.framework,
					);

					const template = registry.templates.find(
						(entry) =>
							entry.framework === module.framework &&
							templateMatchesId(entry.id, module.template.id) &&
							entry.version === module.template.version,
					);

					const hasAdapters = registry.adapters.some(
						(adapter) => adapter.addon === addon.id,
					);

					if (!template && !hasAdapters) continue;

					yield* validateAddonAgainstSelection(
						addon,
						framework,
						template,
						registry.adapters,
					);
				}
			}

		const definitions: ReadonlyArray<Definition<ConfigValue>> =
			yield* resolveDependencies(
				config,
				registry,
				selection.templates,
				selection.directAddons,
			);

		const baseEvaluated: ReadonlyArray<EvaluatedDefinition> =
			yield* evaluateDefinitions(
				intent.commandVersions,
				config,
				definitions,
				registry.frameworks,
				commandProbe,
			);

		const adoptedEvaluations = expandAdoptedTemplateEvaluations(
			baseEvaluated,
			registry,
			discovered,
		);

		const previousRecords = seed?.records ?? existingManifest.modules;
		const resolvedModules = yield* collectModules(
			discovered,
			previousRecords,
			adoptedEvaluations,
		);

		const unresolved: UnresolvedTemplateInstances =
			intent._tag === "Create"
				? { keys: new Set(), templateIds: new Set() }
				: unresolvedTemplateInstances(
						adoptedEvaluations,
						registry,
						resolvedModules.moduleIdsByKey,
						discovered,
						seed?.additions ?? [],
					);

		const evaluated: ReadonlyArray<EvaluatedDefinition> =
			unresolved.keys.size === 0
				? adoptedEvaluations
				: withoutUnresolvedInstances(adoptedEvaluations, unresolved);

		const {
			ensuredIds,
			moduleIdsByKey,
			modules: mergedModules,
			onDiskSlots,
		} = unresolved.keys.size === 0
			? resolvedModules
			: yield* collectModules(discovered, previousRecords, evaluated);

		const discoveredIds = new Set(discovered.map((module) => module.id));
		const baseInstalls =
			intent._tag === "Create"
				? selection.directAddons.map((addon) => ({
						definitionId: addon.id,
						targets: buildTargetCandidates(
							addon,
							config,
							mergedModules,
							registry.frameworks,
							registry.adapters,
						),
					}))
				: intent.installs.map((install) => {
						const addon = registry.addons.find(
							(entry) => entry.id === install.definitionId,
						);

						if (addon?.targetMode !== "multiple") return install;

						const candidates = buildTargetCandidates(
							addon,
							config,
							mergedModules,
							registry.frameworks,
							registry.adapters,
						);

						const installedIds = new Set(
							install.targets.flatMap((target) =>
								target.kind === "module" ? [target.moduleId] : [],
							),
						);

						const existingTargets = candidates.filter(
							(target) =>
								target.kind === "module" && discoveredIds.has(target.moduleId),
						);

						if (
							existingTargets.length === 0 ||
							existingTargets.some(
								(target) =>
									target.kind === "module" &&
									!installedIds.has(target.moduleId),
							)
						)
							return install;

						const newTargets = candidates.filter(
							(target) =>
								target.kind === "module" && !discoveredIds.has(target.moduleId),
						);

						return { ...install, targets: [...install.targets, ...newTargets] };
					});

		const evaluatedDefinitionIds = new Set(
			evaluated.map((entry) => entry.definitionId),
		);

		const dependencyAdapterInstalls = registry.addons
			.filter(
				(addon) =>
					evaluatedDefinitionIds.has(addon.id) &&
					registry.adapters.some((adapter) => adapter.addon === addon.id) &&
					!baseInstalls.some((install) => install.definitionId === addon.id),
			)
			.map((addon) => ({
				definitionId: addon.id,
				targets: buildTargetCandidates(
					addon,
					config,
					mergedModules,
					registry.frameworks,
					registry.adapters,
				),
			}));

		const defaultCreateInstalls = [
			...baseInstalls,
			...dependencyAdapterInstalls,
		];

		for (const install of defaultCreateInstalls) {
			const addon = registry.addons.find(
				(entry) => entry.id === install.definitionId,
			);

			if (!addon)
				return yield* new ForgeError({
					message: `This project installs ${install.definitionId}, which this version of Forge doesn't have.`,
				});

			if (addon.targetMode === "single" && install.targets.length > 1)
				return yield* new ForgeError({
					message: `Only one module can take ${addon.id}, but ${listAnd.format(
						install.targets.map((target) =>
							target.kind === "project"
								? "the whole project"
								: (mergedModules.find((module) => module.id === target.moduleId)
										?.root ?? target.moduleId),
						),
					)} are selected.`,
				});
		}

		const selectedTargets: SelectedTargets = new Map(
			defaultCreateInstalls.map((install) => [
				install.definitionId,
				install.targets,
			]),
		);

		const adapterEvaluations: ReadonlyArray<EvaluatedDefinition> =
			yield* evaluateAdapters(
				config,
				evaluated,
				registry,
				mergedModules,
				selectedTargets,
				commandProbe,
			);

		const allEvaluated: ReadonlyArray<EvaluatedDefinition> = [
			...evaluated,
			...adapterEvaluations,
		];

		const { moduleIdsByKey: allModuleIdsByKey, modules: adapterMergedModules } =
			yield* applyAdapterEnsures(
				adapterEvaluations,
				mergedModules,
				moduleIdsByKey,
				ensuredIds,
				onDiskSlots,
			);

		const modules: ReadonlyArray<ManagedModuleRecord> =
			yield* applyModuleCapabilities(
				allEvaluated,
				adapterMergedModules,
				allModuleIdsByKey,
			);

		const dependencyFormat = dependencyFormatFor(intent.config);
		const staticInputs = yield* collectManagedSurfaceInputs(
			allEvaluated,
			modules,
			allModuleIdsByKey,
		);

		const readBase = (hash: string) => state.readBase(projectRoot, hash);
		const contributed = staticInputs.flatMap(
			(input): ReadonlyArray<ContributedDependency> =>
				input.contribution._tag === "ManagedDependenciesSurfaceContribution"
					? input.contribution.dependencies.map((dependency) => ({
							definitionId: input.definitionId,
							dependency,
						}))
					: [],
		);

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

		const expandWorkspace = Effect.fn("Planner.expandWorkspace")(function* (
			definitionId: string,
			contribution: Contribution,
		) {
			switch (contribution._tag) {
				case "CatalogFileContribution": {
					const previous = yield* previousRender(
						fs,
						readBase,
						projectRoot,
						existingLockfile,
						contribution.path,
					);

					const previousCatalog =
						previous === undefined
							? []
							: yield* attempt(definitionId, () => contribution.read(previous));

					const workspace = yield* workspaceWith(previousCatalog);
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
			yield* renderer.render(
				managedInputs,
				modules.map((module) => ({ ...module.config, root: module.root })),
				dependencyFormat,
				registry.frameworks,
			),
		);

		const collectedLeafFiles = ordered(
			yield* collectLeafFiles(expandedEvaluated, modules, allModuleIdsByKey),
		);

		const leafFiles: ReadonlyArray<TargetedLeafFile> = [
			...collectedLeafFiles,
			...ordered(
				yield* collectDerivedFiles(
					expandedEvaluated,
					modules,
					allModuleIdsByKey,
					renderedSurfaces,
					collectedLeafFiles,
				),
			),
		];

		const writes: ReadonlyArray<PlannedFile> = yield* buildWrites(
			modules,
			renderedSurfaces,
			leafFiles,
		);

		const manifest: Manifest = yield* buildManifest(
			intent.config,
			defaultCreateInstalls.filter((install) => install.targets.length > 0),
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
		return {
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

	const planCreate = Effect.fn("Planner.planCreate")(function* <
		Input extends Record<string, unknown>,
		ConfigValue extends Input,
	>(
		projectRoot: string,
		config: NoInfer<Input>,
		registry: DefinitionRegistry<ConfigValue, Input>,
		commandVersions: Readonly<Record<string, string>>,
	) {
		return yield* plan(projectRoot, registry, {
			_tag: "Create",
			commandVersions,
			config,
		});
	});

	const planInstalled = Effect.fn("Planner.planInstalled")(function* <
		Input extends Record<string, unknown>,
		ConfigValue extends Input,
	>(
		projectRoot: string,
		config: NoInfer<Input>,
		installs: ReadonlyArray<InstallRecord>,
		registry: DefinitionRegistry<ConfigValue, Input>,
		commandVersions: Readonly<Record<string, string>>,
		seed?: InstalledPlanningSeed,
	) {
		return yield* plan(
			projectRoot,
			registry,
			{
				_tag: "Installed",
				commandVersions,
				config,
				installs,
			},
			seed,
		);
	});

	return { planCreate, planInstalled };
});

type PlannerService = Effect.Success<typeof makePlanner>;

export class Planner extends Context.Service<Planner, PlannerService>()(
	"Planner",
) {
	static readonly Default = Layer.effect(Planner, makePlanner);
}
