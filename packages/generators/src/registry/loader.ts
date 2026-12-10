import type { AddonDefinition, DependencyRef, TemplateRef } from "@ryuugg/core";
import { Schema } from "effect";
import type { ForgeConfig } from "../config";
import type { ResolvedForgeConfig } from "../resolved-config";
import { firstPartyCatalog, firstPartyRegistry } from "./first-party";
import type {
	AddonCatalogEntry,
	CatalogEntry,
	LoadedAddonDefinition,
	LoadedDefinitionRegistry,
} from "./types";

export class AddonNotFoundError extends Schema.TaggedError<AddonNotFoundError>()(
	"AddonNotFoundError",
	{ addonId: Schema.String },
) {
	override get message() {
		return `Addon Not Found: ${this.addonId}`;
	}
}

export const catalog = firstPartyCatalog;

export function listCatalogEntries(kind?: CatalogEntry["kind"]) {
	return kind
		? firstPartyCatalog.filter((entry) => entry.kind === kind)
		: [...firstPartyCatalog];
}

export function getCatalogEntry(id: string) {
	return firstPartyCatalog.find((entry) => entry.id === id);
}

export function listVisibleAddons() {
	return firstPartyCatalog.filter(
		(entry): entry is AddonCatalogEntry =>
			entry.kind === "addon" && entry.available && entry.hidden === false,
	);
}

export function loadAddonDefinition(id: string): LoadedAddonDefinition {
	const addon = firstPartyRegistry.addons.find((entry) => entry.id === id);
	if (!addon) throw new AddonNotFoundError({ addonId: id });

	return {
		addon,
		catalogEntry: firstPartyCatalog.find(
			(entry): entry is AddonCatalogEntry =>
				entry.kind === "addon" && entry.id === id,
		),
	};
}

export function loadDefinitionRegistry(): LoadedDefinitionRegistry {
	return {
		catalog: firstPartyCatalog,
		registry: firstPartyRegistry,
	};
}

export interface RemovalBlockers {
	readonly dependents: ReadonlyArray<AddonDefinition<ResolvedForgeConfig>>;
	readonly frameworks: ReadonlyArray<string>;
}

export function findRemovalBlockers(
	addonId: string,
	config: ForgeConfig,
	installedIds: ReadonlyArray<string>,
	moduleTemplates: ReadonlyArray<TemplateRef>,
	registry: LoadedDefinitionRegistry["registry"] = firstPartyRegistry,
): RemovalBlockers {
	const removed = registry.addons.find((entry) => entry.id === addonId);
	if (!removed) return { dependents: [], frameworks: [] };

	const byId = new Map(registry.addons.map((entry) => [entry.id, entry]));
	const resolved = registry.resolveConfig(config);

	const blocksRemoval = (dependent: {
		readonly dependencies: ReadonlyArray<DependencyRef>;
	}) => {
		const dependsOnRemoved = dependent.dependencies.some(
			(dependency) => dependency.type === "addon" && dependency.id === addonId,
		);

		if (!dependsOnRemoved) return false;

		return !dependent.dependencies.some((dependency) => {
			if (dependency.type !== "addon" || dependency.id === addonId)
				return false;

			const alternative = byId.get(dependency.id);
			return (
				alternative !== undefined &&
				alternative.category === removed.category &&
				alternative.when(resolved)
			);
		});
	};

	const dependents = installedIds.flatMap((installedId) => {
		if (installedId === addonId) return [];
		const installed = byId.get(installedId);
		return installed && blocksRemoval(installed) ? [installed] : [];
	});

	const frameworks = [
		...new Set(
			registry.templates
				.filter(
					(template) =>
						moduleTemplates.some(
							(moduleTemplate) =>
								template.id === moduleTemplate.id &&
								template.version === moduleTemplate.version,
						) && blocksRemoval(template),
				)
				.map(
					(template) =>
						registry.frameworks.find(
							(framework) => framework.id === template.framework,
						)?.name ?? template.framework,
				),
		),
	];

	return { dependents, frameworks };
}
