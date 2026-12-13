import { Effect, Result } from "effect";
import type {
	AddonDefinition,
	DefinitionRegistry,
	TemplateDefinition,
} from "../authoring";
import { validateAddonAgainstSelection } from "../authoring";
import { ConfigStore, type DiscoveredModule } from "../config";
import { ForgeError } from "../errors";
import type { InstalledPlanningSeed, PlanIntent } from "../planner";
import {
	type Definition,
	definitionKey,
	type Selection,
} from "../planner-evaluation";
import { moveModules } from "../relocation";
import { State } from "../state";
import type { Lockfile, Manifest } from "../state-format";
import { listAnd } from "./messages";

export interface Selected<C> {
	readonly projectRoot: string;
	readonly registry: DefinitionRegistry<C>;
	readonly intent: PlanIntent<Record<string, unknown>>;
	readonly seed: InstalledPlanningSeed | undefined;
	readonly config: C;
	readonly discovered: ReadonlyArray<DiscoveredModule>;
	readonly existingManifest: Manifest;
	readonly existingLockfile: Lockfile;
	readonly directAddons: ReadonlyArray<AddonDefinition<C>>;
	readonly definitions: ReadonlyArray<Definition<C>>;
}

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

export const select = Effect.fn("Planner.select")(function* <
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
			? yield* ConfigStore.discover(projectRoot)
			: seed.modules,
		seed?.directoryMoves ?? [],
	);

	const existingManifest = yield* State.readManifestOrDefault(projectRoot);
	const existingLockfile = yield* State.readLockfile(projectRoot);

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
									template.id === module.template.id &&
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

				const module = discovered.find((entry) => entry.id === target.moduleId);
				if (module?.type !== "app") continue;

				const framework = registry.frameworks.find(
					(entry) => entry.id === module.framework,
				);

				const template = registry.templates.find(
					(entry) =>
						entry.framework === module.framework &&
						entry.id === module.template.id &&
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

	const selected: Selected<ConfigValue> = {
		projectRoot,
		registry,
		intent,
		seed,
		config,
		discovered,
		existingManifest,
		existingLockfile,
		directAddons: selection.directAddons,
		definitions,
	};

	return selected;
});
