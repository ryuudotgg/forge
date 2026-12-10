import type {
	AdapterDefinition,
	AddonDefinition,
	CapabilityId,
	DefinitionRegistry,
	FrameworkDefinition,
	FrameworkId,
	ManagedSurfaceName,
	TargetMode,
	TemplateDefinition,
} from "@ryuugg/core";
import { deriveAddonFrameworks } from "@ryuugg/core";
import type { ForgeConfig } from "../config";

export type CatalogKind = "addon" | "framework" | "template";

interface CatalogMetadataBase {
	readonly description: string;
	readonly docsUrl?: string;
	readonly experimental: boolean;
	readonly hidden: boolean;
	readonly id: string;
	readonly keywords: ReadonlyArray<string>;
	readonly kind: CatalogKind;
	readonly name: string;
	readonly summary: string;
}

export interface FirstPartyFrameworkMetadata extends CatalogMetadataBase {
	readonly category?: "backend" | "mobile" | "web";
	readonly kind: "framework";
}

export interface FirstPartyTemplateMetadata extends CatalogMetadataBase {
	readonly kind: "template";
}

export interface FirstPartyAddonMetadata extends CatalogMetadataBase {
	readonly kind: "addon";
}

interface CatalogEntryBase extends CatalogMetadataBase {
	readonly available: boolean;
	readonly category: string;
	readonly source: "first-party";
}

export interface FrameworkCatalogEntry extends CatalogEntryBase {
	readonly kind: "framework";
	readonly slots: ReadonlyArray<string>;
}

export interface TemplateCatalogEntry extends CatalogEntryBase {
	readonly framework: string;
	readonly kind: "template";
	readonly version: number;
}

export interface AddonCatalogEntry extends CatalogEntryBase {
	readonly capabilities?: ReadonlyArray<CapabilityId>;
	readonly frameworks?: ReadonlyArray<FrameworkId>;
	readonly kind: "addon";
	readonly requiredSlots?: ReadonlyArray<ManagedSurfaceName>;
	readonly targetMode: TargetMode;
}

export type CatalogEntry =
	| AddonCatalogEntry
	| FrameworkCatalogEntry
	| TemplateCatalogEntry;

export interface LoadedDefinitionRegistry {
	readonly catalog: ReadonlyArray<CatalogEntry>;
	readonly registry: DefinitionRegistry<ForgeConfig>;
}

export interface LoadedAddonDefinition {
	readonly addon: AddonDefinition<ForgeConfig>;
	readonly catalogEntry?: AddonCatalogEntry;
}

export function frameworkCatalogEntry(
	framework: FrameworkDefinition,
	metadata: FirstPartyFrameworkMetadata,
): FrameworkCatalogEntry {
	return {
		available: true,
		category: metadata.category ?? "web",
		description: metadata.description,
		docsUrl: metadata.docsUrl,
		experimental: metadata.experimental,
		hidden: metadata.hidden,
		id: metadata.id,
		keywords: metadata.keywords,
		kind: "framework",
		name: metadata.name,
		slots: framework.slots,
		source: "first-party",
		summary: metadata.summary,
	};
}

export function templateCatalogEntry(
	template: TemplateDefinition<ForgeConfig>,
	metadata: FirstPartyTemplateMetadata,
): TemplateCatalogEntry {
	return {
		available: true,
		category: template.category,
		description: metadata.description,
		docsUrl: metadata.docsUrl,
		experimental: metadata.experimental,
		framework: template.framework,
		hidden: metadata.hidden,
		id: metadata.id,
		keywords: metadata.keywords,
		kind: "template",
		name: metadata.name,
		source: "first-party",
		summary: metadata.summary,
		version: template.version,
	};
}

export function addonCatalogEntry(
	addon: AddonDefinition<ForgeConfig>,
	metadata: FirstPartyAddonMetadata,
	adapters: ReadonlyArray<AdapterDefinition<ForgeConfig>>,
): AddonCatalogEntry {
	const addonAdapters = adapters.filter(
		(adapter) => adapter.addon === addon.id,
	);

	const frameworks = deriveAddonFrameworks(addon, adapters);

	const capabilities = addon.compatibility?.package?.capabilities;
	const requiredSlots = [
		...new Set([
			...addonAdapters.flatMap((adapter) => adapter.requiredSlots),
			...(addon.compatibility?.app?.requiredSlots ?? []),
			...(addon.compatibility?.package?.requiredSlots ?? []),
		]),
	];

	return {
		available: true,
		capabilities,
		category: addon.category,
		description: metadata.description,
		docsUrl: metadata.docsUrl,
		experimental: metadata.experimental,
		frameworks,
		hidden: metadata.hidden,
		id: metadata.id,
		keywords: metadata.keywords,
		kind: "addon",
		name: metadata.name,
		requiredSlots: requiredSlots.length > 0 ? requiredSlots : undefined,
		source: "first-party",
		summary: metadata.summary,
		targetMode: addon.targetMode,
	};
}

export function announcedCatalogEntry(
	kind: "framework",
	id: string,
	name: string,
	category?: string,
): FrameworkCatalogEntry;

export function announcedCatalogEntry(
	kind: "addon",
	id: string,
	name: string,
	category: string,
): AddonCatalogEntry;

export function announcedCatalogEntry(
	kind: "addon" | "framework",
	id: string,
	name: string,
	category = "web",
): AddonCatalogEntry | FrameworkCatalogEntry {
	const summary = `${name} support is coming soon.`;
	const metadata: Omit<CatalogEntryBase, "kind"> = {
		available: false,
		category,
		description: summary,
		experimental: false,
		hidden: false,
		id,
		keywords: [],
		name,
		source: "first-party",
		summary,
	};

	if (kind === "framework")
		return {
			...metadata,
			kind,
			slots: [],
		};

	return {
		...metadata,
		frameworks: [],
		kind,
		targetMode: "multiple",
	};
}
