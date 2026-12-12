import { Effect } from "effect";
import type {
	Contribution,
	DefinitionRegistry,
	EnsureModuleContribution,
	ResolvedModuleTarget,
	TargetRef,
} from "../authoring";
import { CommandProbe } from "../command";
import type { DiscoveredModule } from "../config";
import type { TemplateAddition } from "../planner";
import {
	type EvaluatedDefinition,
	evaluateDefinitions,
} from "../planner-evaluation";
import {
	assignModuleIds,
	collectModules,
	type ModuleIdentity,
} from "./modules";
import type { Selected } from "./select";

function retargetAdoptedTarget<T extends TargetRef>(
	target: T,
	moduleKey: string,
	module: DiscoveredModule,
): T | ResolvedModuleTarget {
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
								target: retargetAdoptedTarget(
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
				target: retargetAdoptedTarget(contribution.target, moduleKey, module),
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
	moduleIdsByKey: ReadonlyMap<string, ModuleIdentity>,
	additions: ReadonlyArray<TemplateAddition>,
): UnresolvedTemplateInstances {
	const templateIds = new Set(
		registry.templates.map((template) => template.id),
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
					typeof moduleId === "string"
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
			unresolved.templateIds.has(target.template.id));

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

export const evaluate = Effect.fn("Planner.evaluate")(function* <
	C extends Record<string, unknown>,
>(selected: Selected<C>) {
	const {
		config,
		definitions,
		registry,
		intent,
		discovered,
		seed,
		existingManifest,
	} = selected;

	const commandProbe = yield* CommandProbe;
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
					seed?.additions ?? [],
				);

	if (unresolved.keys.size === 0)
		return {
			evaluated: adoptedEvaluations,
			...(yield* assignModuleIds(resolvedModules)),
		};

	const evaluated = withoutUnresolvedInstances(adoptedEvaluations, unresolved);
	const retained = yield* collectModules(
		discovered,
		previousRecords,
		evaluated,
	);

	return { evaluated, ...(yield* assignModuleIds(retained)) };
});

export type Evaluated = Effect.Success<ReturnType<typeof evaluate>>;
