import { type Context, Effect } from "effect";
import type {
	AdapterModule,
	AddonDefinition,
	Contribution,
	DefinitionRegistry,
	FileUpdate,
	PlannedStarterGroup,
	TemplateDefinition,
} from "./authoring";
import {
	addonDeclaresFramework,
	validateAdapterAgainstModule,
} from "./authoring";
import { CommandProbe } from "./command";
import type { Config, ModuleId, Slots } from "./config";
import { ForgeError, Refusal } from "./errors";
import type { filePath } from "./operations";
import type { RenderBucket } from "./renderer";
import type { InstallTarget } from "./state-format";

export type Definition<ConfigValue> =
	| TemplateDefinition<ConfigValue>
	| AddonDefinition<ConfigValue>;

export interface Selection<ConfigValue> {
	readonly directAddons: ReadonlyArray<AddonDefinition<ConfigValue>>;
	readonly templates: ReadonlyArray<TemplateDefinition<ConfigValue>>;
}

export interface EvaluatedDefinition {
	readonly contributions: ReadonlyArray<Contribution>;
	readonly definitionId: string;
	readonly order: number;
}

export type EvaluationPhaseError = ForgeError | Refusal;

export interface ManagedModuleRecord {
	readonly config: Config;
	readonly definitionIds: ReadonlyArray<string>;
	readonly id: ModuleId;
	readonly root: string;
}

export interface ModuleTargetingState {
	readonly ensuredIds: ReadonlySet<ModuleId>;
	readonly moduleIdsByKey: ReadonlyMap<string, ModuleId>;
	readonly modules: ReadonlyArray<ManagedModuleRecord>;
	readonly onDiskSlots: ReadonlyMap<ModuleId, Slots>;
}

export type SelectedTargets = ReadonlyMap<string, ReadonlyArray<InstallTarget>>;

export interface TargetedLeafFile {
	readonly bucket: RenderBucket;
	readonly content: string;
	readonly generators: ReadonlyArray<string>;
	readonly path: ReturnType<typeof filePath>;
	readonly update?: FileUpdate;
	readonly group?: PlannedStarterGroup;
	readonly generated?: boolean;
	readonly mergeKind?: "yaml";
}

export function definitionKey<ConfigValue>(
	definition: Definition<ConfigValue>,
) {
	return `${definition._tag}:${definition.id}`;
}

function isRefusal(cause: unknown): cause is { readonly message: string } {
	return (
		typeof cause === "object" &&
		cause !== null &&
		"_tag" in cause &&
		cause._tag === "Refusal" &&
		"message" in cause &&
		typeof cause.message === "string"
	);
}

export function contributionFailure(subject: string, cause: unknown) {
	if (isRefusal(cause)) return new Refusal({ message: cause.message });

	return new ForgeError({
		message: `Planning ${subject} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
		cause,
	});
}

function normalizeContributionResult(
	generatorId: string,
	contribute: () =>
		| ReadonlyArray<Contribution>
		| Promise<ReadonlyArray<Contribution>>
		| Effect.Effect<ReadonlyArray<Contribution>, ForgeError, CommandProbe>,
): Effect.Effect<
	ReadonlyArray<Contribution>,
	ForgeError | Refusal,
	CommandProbe
> {
	return Effect.suspend(() => {
		let result: ReturnType<typeof contribute>;
		try {
			result = contribute();
		} catch (error) {
			return Effect.fail(contributionFailure(generatorId, error));
		}

		if (Effect.isEffect(result)) return result;
		if (result instanceof Promise)
			return Effect.tryPromise({
				try: () => result,
				catch: (cause) => contributionFailure(generatorId, cause),
			});

		return Effect.succeed(result);
	});
}

const listAnd = new Intl.ListFormat("en", {
	style: "long",
	type: "conjunction",
});

const orderDefinitions = <ConfigValue>(
	definitions: ReadonlyArray<Definition<ConfigValue>>,
) => {
	const byId = new Map(
		definitions.map((definition) => [definition.id, definition]),
	);

	const visited = new Set<string>();
	const visiting = new Set<string>();

	const ordered: Definition<ConfigValue>[] = [];

	const visit = (
		definition: Definition<ConfigValue>,
	): Effect.Effect<void, ForgeError> =>
		Effect.gen(function* () {
			if (visited.has(definitionKey(definition))) return;
			if (visiting.has(definitionKey(definition))) {
				const chain = [...visiting];
				const cycle = chain
					.slice(chain.indexOf(definitionKey(definition)))
					.map((key) => key.slice(key.indexOf(":") + 1));

				return yield* new ForgeError({
					message: `Forge can't order ${listAnd.format(cycle)}, because they depend on each other in a cycle.`,
				});
			}

			visiting.add(definitionKey(definition));

			for (const dependency of definition.dependencies) {
				const next = byId.get(dependency.id);
				if (!next) continue;
				yield* visit(next);
			}

			visiting.delete(definitionKey(definition));
			visited.add(definitionKey(definition));

			ordered.push(definition);
		});

	return Effect.gen(function* () {
		for (const definition of definitions) yield* visit(definition);
		return ordered;
	});
};

export const evaluateDefinitions = Effect.fn("Planner.evaluateDefinitions")(
	function* <ConfigValue extends Record<string, unknown>>(
		commandVersions: Readonly<Record<string, string>>,
		config: ConfigValue,
		definitions: ReadonlyArray<Definition<ConfigValue>>,
		frameworks: DefinitionRegistry<ConfigValue>["frameworks"],
		commandProbe: Context.Service.Shape<typeof CommandProbe>,
	) {
		const ordered = yield* orderDefinitions(definitions);
		return yield* Effect.forEach(ordered, (definition, order) =>
			normalizeContributionResult(definition.id, () =>
				definition.contribute({
					commandVersions,
					config,
					frameworks,
				}),
			).pipe(
				Effect.provideService(CommandProbe, commandProbe),
				Effect.map(
					(contributions) =>
						({
							contributions,
							definitionId: definition.id,
							order,
						}) satisfies EvaluatedDefinition,
				),
			),
		);
	},
);

export const evaluateAdapters = Effect.fn("Planner.evaluateAdapters")(
	function* <ConfigValue extends Record<string, unknown>>(
		config: ConfigValue,
		evaluated: ReadonlyArray<EvaluatedDefinition>,
		registry: DefinitionRegistry<ConfigValue>,
		modules: ReadonlyArray<ManagedModuleRecord>,
		selectedTargets: SelectedTargets,
		commandProbe: Context.Service.Shape<typeof CommandProbe>,
	) {
		const modulesById = new Map(modules.map((module) => [module.id, module]));
		const frameworksById = new Map(
			registry.frameworks.map((framework) => [framework.id, framework]),
		);

		const orderByDefinitionId = new Map(
			evaluated.map((entry) => [entry.definitionId, entry.order]),
		);

		const adapterEvaluations: EvaluatedDefinition[] = [];
		for (const addon of registry.addons) {
			const addonAdapters = registry.adapters.filter(
				(adapter) => adapter.addon === addon.id,
			);

			if (addonAdapters.length === 0) continue;

			const order = orderByDefinitionId.get(addon.id);
			if (order === undefined) continue;

			const targets = selectedTargets.get(addon.id) ?? [];
			for (const target of targets) {
				if (target.kind !== "module")
					return yield* new ForgeError({
						message: `The whole project can't take ${addon.id}, which only targets an app.`,
					});

				const module = modulesById.get(target.moduleId);
				if (!module) continue;
				if (module.config.type !== "app") continue;

				const framework = frameworksById.get(module.config.framework);
				if (!framework)
					return yield* new ForgeError({
						path: module.root,
						message: `${module.root} uses ${module.config.framework}, which no installed framework defines, so ${addon.id} can't adapt to it.`,
					});

				const adapter = addonAdapters.find(
					(entry) => entry.framework === framework.id,
				);

				if (!adapter && addonDeclaresFramework(addon, framework.id)) continue;
				if (!adapter)
					return yield* new ForgeError({
						message: `${addon.name} does not support ${framework.name} yet.`,
					});

				const adapterModule: AdapterModule = {
					config: module.config,
					id: module.id,
					root: module.root,
				};

				yield* validateAdapterAgainstModule(addon, adapter, adapterModule);

				const contributions = yield* normalizeContributionResult(
					`${addon.id} for ${module.root}`,
					() =>
						adapter.contribute({
							config,
							framework,
							module: adapterModule,
							slots: adapterModule.config.slots,
						}),
				).pipe(Effect.provideService(CommandProbe, commandProbe));

				adapterEvaluations.push({
					contributions,
					definitionId: addon.id,
					order,
				});
			}
		}

		return adapterEvaluations;
	},
);
