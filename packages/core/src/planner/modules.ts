import { Effect } from "effect";
import type { EnsureModuleContribution } from "../authoring";
import {
	ConfigStore,
	type DiscoveredModule,
	type ModuleId,
	type Slots,
} from "../config";
import { ForgeError } from "../errors";
import type {
	EvaluatedDefinition,
	ManagedModuleRecord,
	ModuleTargetingState,
} from "../planner-evaluation";
import type { Manifest, ModuleRecord } from "../state-format";
import { listAnd } from "./messages";

export type ModuleIdentity = ModuleId | symbol;

interface MatchedModule {
	readonly id: ModuleIdentity;
	readonly config: EnsureModuleContribution["module"];
	readonly definitionIds: ReadonlyArray<string>;
	readonly root: string;
}

function sameModuleIdentity(
	config: EnsureModuleContribution["module"],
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
	modules: Iterable<MatchedModule>,
	ensuredIds: ReadonlySet<ModuleIdentity>,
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

function moduleKind(config: { readonly type: "app" | "package" }) {
	return config.type === "app" ? "an app" : "a package";
}

function declaredBy(definitionIds: ReadonlyArray<string>) {
	return definitionIds.length === 0
		? "this project"
		: listAnd.format(definitionIds);
}

function mergeEnsuredModule(
	existing: MatchedModule | undefined,
	ensured: EnsureModuleContribution,
	moduleId: ModuleIdentity,
	definitionId: string,
	alreadyEnsured: boolean,
	onDiskSlots: Slots,
): Effect.Effect<MatchedModule, ForgeError> {
	const nextConfig = ensured.module;
	if (!existing)
		return Effect.succeed({
			config: nextConfig,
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

export const mergeEnsures = Effect.fn("Planner.mergeEnsures")(function* (
	initialModules: ReadonlyArray<ManagedModuleRecord>,
	evaluated: ReadonlyArray<EvaluatedDefinition>,
	initialModuleIdsByKey: ReadonlyMap<string, ModuleId>,
	initialEnsuredIds: ReadonlySet<ModuleId>,
	onDiskSlots: ReadonlyMap<ModuleId, Slots>,
) {
	const byRoot = new Map<string, MatchedModule>(
		initialModules.map((module) => [module.root, module]),
	);

	const byId = new Map<ModuleIdentity, MatchedModule>(
		initialModules.map((module) => [module.id, module]),
	);

	const byKey = new Map<string, ModuleIdentity>(initialModuleIdsByKey);

	const ensuredIds = new Set<ModuleIdentity>(initialEnsuredIds);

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

				const moduleId = existing?.id ?? Symbol(contribution.moduleKey);
				const merged = yield* mergeEnsuredModule(
					existing,
					contribution,
					moduleId,
					entry.definitionId,
					ensuredIds.has(moduleId),
					typeof moduleId === "string" ? (onDiskSlots.get(moduleId) ?? {}) : {},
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
	};
});

export const collectModules = Effect.fn("Planner.collectModules")(function* (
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

function hasAssignedId(module: MatchedModule): module is ManagedModuleRecord {
	return (
		typeof module.id === "string" &&
		"id" in module.config &&
		module.config.id === module.id
	);
}

export const assignModuleIds = Effect.fn("Planner.assignModuleIds")(function* (
	matched: Effect.Success<ReturnType<typeof mergeEnsures>>,
) {
	const used = new Set(matched.onDiskSlots.keys());
	for (const module of matched.modules)
		if (typeof module.id === "string") used.add(module.id);

	const assigned = new Map<symbol, ModuleId>();
	for (const identity of matched.ensuredIds) {
		if (typeof identity === "string") continue;

		const id = yield* ConfigStore.generateId(used);
		used.add(id);
		assigned.set(identity, id);
	}

	const resolve = (identity: ModuleIdentity) => {
		if (typeof identity === "string") return identity;

		const id = assigned.get(identity);
		if (id === undefined)
			throw new Error(`Missing Module Id: ${String(identity)}`);

		return id;
	};

	const modules = matched.modules.map((module): ManagedModuleRecord => {
		if (hasAssignedId(module)) return module;
		const id = resolve(module.id);
		return { ...module, id, config: { ...module.config, id } };
	});

	return {
		modules,
		moduleIdsByKey: new Map(
			[...matched.moduleIdsByKey].map(([key, identity]) => [
				key,
				resolve(identity),
			]),
		),
		ensuredIds: new Set([...matched.ensuredIds].map(resolve)),
		onDiskSlots: matched.onDiskSlots,
	} satisfies ModuleTargetingState;
});
