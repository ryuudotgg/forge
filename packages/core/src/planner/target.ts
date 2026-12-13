import { Effect } from "effect";
import type {
	AdapterDefinition,
	AddonDefinition,
	DefinitionRegistry,
	TargetRef,
} from "../authoring";
import { isAddonCompatibleWithModule } from "../authoring";
import { CommandProbe } from "../command";
import type { ModuleId } from "../config";
import { ForgeError } from "../errors";
import {
	type EvaluatedDefinition,
	evaluateAdapters,
	type ManagedModuleRecord,
	type SelectedTargets,
} from "../planner-evaluation";
import type { RenderBucket } from "../renderer";
import type { InstallTarget } from "../state-format";
import type { Evaluated } from "./evaluate";
import { listAnd } from "./messages";
import { assignModuleIds, mergeEnsures } from "./modules";
import type { Selected } from "./select";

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

export const resolveModuleTargets = (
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
						target.template.id === module.config.template.id &&
						module.config.template.version === target.template.version,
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

						const capabilities = new Set([
							...(module.config.capabilities ?? []),
							...contribution.capabilities,
						]);

						byId.set(module.id, {
							...module,
							config: { ...module.config, capabilities: [...capabilities] },
						});
					}
				}

		return [...byId.values()];
	},
);

function selectInstalls<C>(selected: Selected<C>, evaluation: Evaluated) {
	const { config, registry, discovered, directAddons, intent } = selected;
	const { evaluated, modules: mergedModules } = evaluation;
	const candidatesFor = (addon: AddonDefinition<C>) =>
		buildTargetCandidates(
			addon,
			config,
			mergedModules,
			registry.frameworks,
			registry.adapters,
		);

	const installFor = (addon: AddonDefinition<C>) => ({
		definitionId: addon.id,
		targets: candidatesFor(addon),
	});

	const discoveredIds = new Set(discovered.map((module) => module.id));
	const baseInstalls =
		intent._tag === "Create"
			? directAddons.map(installFor)
			: intent.installs.map((install) => {
					const addon = registry.addons.find(
						(entry) => entry.id === install.definitionId,
					);

					if (addon?.targetMode !== "multiple") return install;

					const candidates = candidatesFor(addon);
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
								target.kind === "module" && !installedIds.has(target.moduleId),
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
		.map(installFor);

	return [...baseInstalls, ...dependencyAdapterInstalls];
}

export const target = Effect.fn("Planner.target")(function* <
	C extends Record<string, unknown>,
>(selected: Selected<C>, evaluation: Evaluated) {
	const { config, registry } = selected;
	const {
		evaluated,
		modules: mergedModules,
		ensuredIds,
		moduleIdsByKey,
		onDiskSlots,
	} = evaluation;

	const installs = selectInstalls(selected, evaluation);
	const commandProbe = yield* CommandProbe;

	for (const install of installs) {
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
		installs.map((install) => [install.definitionId, install.targets]),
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

	const matched = yield* mergeEnsures(
		mergedModules,
		adapterEvaluations,
		moduleIdsByKey,
		ensuredIds,
		onDiskSlots,
	);

	const { moduleIdsByKey: allModuleIdsByKey, modules: adapterMergedModules } =
		yield* assignModuleIds(matched);

	const modules: ReadonlyArray<ManagedModuleRecord> =
		yield* applyModuleCapabilities(
			allEvaluated,
			adapterMergedModules,
			allModuleIdsByKey,
		);

	return { installs, modules, allEvaluated, allModuleIdsByKey };
});

export type Targeted = Effect.Success<ReturnType<typeof target>>;
