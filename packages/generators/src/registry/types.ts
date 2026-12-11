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
import type { ResolvedForgeConfig } from "../resolved-config";

export type CatalogKind = "addon" | "framework" | "template";

export interface CatalogText {
	readonly description: string;
	readonly docsUrl?: string;
	readonly experimental?: boolean;
	readonly hidden?: boolean;
	readonly keywords: ReadonlyArray<string>;
	readonly summary: string;
}

export interface FrameworkCatalogText extends CatalogText {
	readonly category?: "backend" | "mobile" | "web";
}

export type Catalogued<
	Definition,
	Text extends CatalogText = CatalogText,
> = Definition & { readonly catalog: Text };

export function catalogued<Definition extends object, Text extends CatalogText>(
	definition: Definition,
	catalog: Text,
): Catalogued<Definition, Text> {
	return { ...definition, catalog };
}

export interface FrameworkCell {
	readonly framework: Catalogued<FrameworkDefinition, FrameworkCatalogText>;
	readonly template: Catalogued<TemplateDefinition<ResolvedForgeConfig>>;
}

interface CatalogEntryBase {
	readonly available: boolean;
	readonly category: string;
	readonly description: string;
	readonly docsUrl?: string;
	readonly experimental: boolean;
	readonly hidden: boolean;
	readonly id: string;
	readonly keywords: ReadonlyArray<string>;
	readonly kind: CatalogKind;
	readonly name: string;
	readonly source: "first-party";
	readonly summary: string;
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
	readonly registry: DefinitionRegistry<ResolvedForgeConfig, ForgeConfig>;
}

export interface LoadedAddonDefinition {
	readonly addon: AddonDefinition<ResolvedForgeConfig>;
	readonly catalogEntry?: AddonCatalogEntry;
}

export function frameworkCatalogEntry(
	framework: FrameworkCell["framework"],
): FrameworkCatalogEntry {
	const metadata = framework.catalog;
	return {
		available: true,
		category: metadata.category ?? "web",
		description: metadata.description,
		docsUrl: metadata.docsUrl,
		experimental: metadata.experimental ?? false,
		hidden: metadata.hidden ?? false,
		id: framework.id,
		keywords: metadata.keywords,
		kind: "framework",
		name: framework.name,
		slots: framework.slots,
		source: "first-party",
		summary: metadata.summary,
	};
}

export function templateCatalogEntry(
	template: FrameworkCell["template"],
): TemplateCatalogEntry {
	const metadata = template.catalog;
	return {
		available: true,
		category: template.category,
		description: metadata.description,
		docsUrl: metadata.docsUrl,
		experimental: metadata.experimental ?? false,
		framework: template.framework,
		hidden: metadata.hidden ?? false,
		id: template.id,
		keywords: metadata.keywords,
		kind: "template",
		name: template.name,
		source: "first-party",
		summary: metadata.summary,
		version: template.version,
	};
}

export function addonCatalogEntry(
	addon: Catalogued<AddonDefinition<ResolvedForgeConfig>>,
	adapters: ReadonlyArray<AdapterDefinition<ResolvedForgeConfig>>,
): AddonCatalogEntry {
	const metadata = addon.catalog;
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
		experimental: metadata.experimental ?? false,
		frameworks,
		hidden: metadata.hidden ?? false,
		id: addon.id,
		keywords: metadata.keywords,
		kind: "addon",
		name: addon.name,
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
