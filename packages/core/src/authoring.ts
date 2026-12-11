import { Effect, Schema } from "effect";
import type { WorkspaceCatalogEntry, WorkspaceDependencies } from "./catalog";
import type { CommandProbe } from "./command";
import type { AppConfig, ModuleId, PackageConfig, Slots } from "./config";
import { GeneratorError, RegistryError } from "./errors";
import type { Dependency } from "./operations";
import type {
	AnyRecipe,
	RecipeValues,
	TemplateSource,
	VerifiedRecipes,
} from "./recipe";
import type { ImportOrder } from "./sort/imports";

export const packageSlotNames = {
	globalsCss: "globalsCss",
	themeCss: "themeCss",
	utils: "utils",
	postcssConfig: "postcssConfig",
	client: "client",
	provider: "provider",
} as const;

export type PackageSlotName =
	(typeof packageSlotNames)[keyof typeof packageSlotNames];

export type FrameworkId = string;
export type TemplateId = string;
export type AddonId = string;
export type CapabilityId = string;
export type TargetMode = "single" | "multiple";

export type GeneratorCategory =
	| "workspace"
	| "tooling"
	| "linter"
	| "web"
	| "mobile"
	| "backend"
	| "orm"
	| "database"
	| "auth"
	| "style"
	| "nativeStyle"
	| "ui"
	| "runtime"
	| "packageManager"
	| "addon";

export const projectSurfaceNames = {
	rootPackageJson: "rootPackageJson",
	rootTsconfig: "rootTsconfig",
	workspaceConfig: "workspaceConfig",
	biomeConfig: "biomeConfig",
	oxlintConfig: "oxlintConfig",
	oxfmtConfig: "oxfmtConfig",
	gitignore: "gitignore",
	gitattributes: "gitattributes",
	rootEnv: "rootEnv",
	rootEnvExample: "rootEnvExample",
} as const;

export type ProjectSurfaceName =
	(typeof projectSurfaceNames)[keyof typeof projectSurfaceNames];

export const packageManagedSurfaceNames = {
	packageJson: "packageJson",
	tsconfig: "tsconfig",
} as const;

export type PackageManagedSurfaceName =
	(typeof packageManagedSurfaceNames)[keyof typeof packageManagedSurfaceNames];

export type PackageSurfaceName = PackageSlotName | PackageManagedSurfaceName;

export type ManagedSurfaceName = string;

export interface TemplateRef<Id extends TemplateId = TemplateId> {
	readonly id: Id;
	readonly version: number;
}

export interface ProjectTarget {
	readonly _tag: "ProjectTarget";
}

export interface SelectedModuleTarget {
	readonly _tag: "SelectedModuleTarget";
}

export interface EnsuredModuleTarget {
	readonly _tag: "EnsuredModuleTarget";
	readonly moduleKey: string;
}

export interface ResolvedModuleTarget {
	readonly _tag: "ResolvedModuleTarget";
	readonly moduleId: ModuleId;
	readonly moduleRoot: string;
}

export interface SlotPath {
	readonly _tag: "SlotPath";
	readonly module: string;
	readonly target: EnsuredModuleTarget | ResolvedModuleTarget;
	readonly slot: string;
}

export class SlotPathError extends Schema.TaggedError<SlotPathError>()(
	"SlotPathError",
	{
		message: Schema.String,
		module: Schema.String,
		slot: Schema.String,
	},
) {}

export interface TemplateModuleTarget<Id extends TemplateId = TemplateId> {
	readonly _tag: "TemplateModuleTarget";
	readonly template: TemplateRef<Id>;
}

export type ModuleTarget =
	| SelectedModuleTarget
	| EnsuredModuleTarget
	| ResolvedModuleTarget
	| TemplateModuleTarget;

export type TargetRef = ProjectTarget | ModuleTarget;

export function projectTarget(): ProjectTarget {
	return { _tag: "ProjectTarget" };
}

export function selectedModuleTarget(): SelectedModuleTarget {
	return { _tag: "SelectedModuleTarget" };
}

export function ensuredModuleTarget(moduleKey: string): EnsuredModuleTarget {
	return { _tag: "EnsuredModuleTarget", moduleKey };
}

export function moduleTarget(module: AdapterModule): ResolvedModuleTarget {
	return {
		_tag: "ResolvedModuleTarget",
		moduleId: module.id,
		moduleRoot: module.root,
	};
}

export function slotPath(
	target: EnsuredModuleTarget | ResolvedModuleTarget,
	slot: string,
): SlotPath {
	return {
		_tag: "SlotPath",
		module:
			target._tag === "EnsuredModuleTarget"
				? target.moduleKey
				: target.moduleRoot,
		target,
		slot,
	};
}

export function templateModuleTarget<Id extends TemplateId>(
	id: Id,
	version: number,
): TemplateModuleTarget<Id> {
	return { _tag: "TemplateModuleTarget", template: { id, version } };
}

export interface AppCompatibility<Framework extends FrameworkId = FrameworkId> {
	readonly frameworks?: ReadonlyArray<Framework>;
	readonly templates?: ReadonlyArray<TemplateRef>;
	readonly requiredSlots?: ReadonlyArray<string>;
}

export interface PackageCompatibility<
	Capability extends CapabilityId = CapabilityId,
> {
	readonly capabilities?: ReadonlyArray<Capability>;
	readonly requiredSlots?: ReadonlyArray<PackageSlotName>;
}

export interface Compatibility<
	Framework extends FrameworkId = FrameworkId,
	Capability extends CapabilityId = CapabilityId,
> {
	readonly app?: AppCompatibility<Framework>;
	readonly package?: PackageCompatibility<Capability>;
}

type EnsuredModuleShape = Omit<AppConfig, "id"> | Omit<PackageConfig, "id">;

export interface EnsureModuleContribution {
	readonly _tag: "EnsureModuleContribution";
	readonly moduleKey: string;
	readonly root: string;
	readonly module: EnsuredModuleShape;
}

export interface ManagedTextSurfaceContribution {
	readonly _tag: "ManagedTextSurfaceContribution";
	readonly target: TargetRef;
	readonly surface: ManagedSurfaceName;
	readonly content: string;
	readonly priority?: number;
	readonly update?: "starter";
}

export interface ManagedJsonSurfaceContribution {
	readonly _tag: "ManagedJsonSurfaceContribution";
	readonly target: TargetRef;
	readonly surface: ManagedSurfaceName;
	readonly value: Record<string, unknown>;
	readonly priority?: number;
	readonly strategy?: "deep" | "replace";
}

export interface ManagedLinesSurfaceContribution {
	readonly _tag: "ManagedLinesSurfaceContribution";
	readonly target: TargetRef;
	readonly surface: ManagedSurfaceName;
	readonly lines: ReadonlyArray<string>;
	readonly section?: string;
	readonly position?: "start" | "end";
}

export interface ManagedDependenciesSurfaceContribution {
	readonly _tag: "ManagedDependenciesSurfaceContribution";
	readonly target: TargetRef;
	readonly surface:
		| typeof projectSurfaceNames.rootPackageJson
		| "packageJson"
		| typeof packageManagedSurfaceNames.packageJson;
	readonly dependencies: ReadonlyArray<Dependency>;
}

export interface ManagedScriptsSurfaceContribution {
	readonly _tag: "ManagedScriptsSurfaceContribution";
	readonly target: TargetRef;
	readonly surface:
		| typeof projectSurfaceNames.rootPackageJson
		| "packageJson"
		| typeof packageManagedSurfaceNames.packageJson;
	readonly scripts: Record<string, string>;
}

export interface ModuleCapabilitiesContribution<
	Capability extends CapabilityId = CapabilityId,
> {
	readonly _tag: "ModuleCapabilitiesContribution";
	readonly target: ModuleTarget;
	readonly capabilities: ReadonlyArray<Capability>;
}

export type LeafTextFileContribution = {
	readonly _tag: "LeafTextFileContribution";
	readonly target: TargetRef;
	readonly path: string | SlotPath;
	readonly content: string;
	readonly generated?: boolean;
	readonly mergeKind?: "yaml";
} & (
	| { readonly update?: FileUpdate; readonly group?: never }
	| { readonly update: "starter"; readonly group: StarterGroup }
);

export type FileUpdate = "write-once" | "starter";

export interface PlannedProjectModule {
	readonly config: AppConfig | PackageConfig;
	readonly key?: string;
	readonly root: string;
}

export interface PlannedProject {
	readonly files: ReadonlyMap<string, string>;
	readonly modules: ReadonlyArray<PlannedProjectModule>;
}

export interface DerivedTextFileContribution {
	readonly _tag: "DerivedTextFileContribution";
	readonly path: string;
	readonly render: (
		project: PlannedProject,
	) => Effect.Effect<string, GeneratorError>;
	readonly update?: FileUpdate;
}

export interface StarterGroup {
	readonly name: string;
	readonly companion: boolean;
}

export interface PlannedStarterGroup {
	readonly key: string;
	readonly companion: boolean;
}

export interface CatalogFileContribution {
	readonly _tag: "CatalogFileContribution";
	readonly path: string;
	readonly read: (content: string) => ReadonlyArray<WorkspaceCatalogEntry>;
	readonly render: (workspace: WorkspaceDependencies) => string;
}

export interface WorkspaceJsonContribution {
	readonly _tag: "WorkspaceJsonContribution";
	readonly surface: ProjectSurfaceName;
	readonly derive: (
		workspace: WorkspaceDependencies,
	) => Record<string, unknown>;
}

export type Contribution<Capability extends CapabilityId = CapabilityId> =
	| EnsureModuleContribution
	| ManagedTextSurfaceContribution
	| ManagedJsonSurfaceContribution
	| ManagedLinesSurfaceContribution
	| ManagedDependenciesSurfaceContribution
	| ManagedScriptsSurfaceContribution
	| ModuleCapabilitiesContribution<Capability>
	| LeafTextFileContribution
	| DerivedTextFileContribution
	| CatalogFileContribution
	| WorkspaceJsonContribution;

export function ensureAppModule(
	moduleKey: string,
	root: string,
	module: Omit<AppConfig, "id" | "type">,
): EnsureModuleContribution {
	return {
		_tag: "EnsureModuleContribution",
		moduleKey,
		root,
		module: { ...module, type: "app" },
	};
}

export function ensurePackageModule(
	moduleKey: string,
	root: string,
	module: Omit<PackageConfig, "id" | "type">,
): EnsureModuleContribution {
	return {
		_tag: "EnsureModuleContribution",
		moduleKey,
		root,
		module: { ...module, type: "package" },
	};
}

export function surfaceText(
	target: TargetRef,
	surface: ManagedSurfaceName,
	content: string,
	options?: { readonly priority?: number; readonly update?: "starter" },
): ManagedTextSurfaceContribution {
	return {
		_tag: "ManagedTextSurfaceContribution",
		target,
		surface,
		content,
		priority: options?.priority,
		...(options?.update === undefined ? {} : { update: options.update }),
	};
}

export function surfaceJson(
	target: TargetRef,
	surface: ManagedSurfaceName,
	value: Record<string, unknown>,
	options?: {
		readonly priority?: number;
		readonly strategy?: "deep" | "replace";
	},
): ManagedJsonSurfaceContribution {
	return {
		_tag: "ManagedJsonSurfaceContribution",
		target,
		surface,
		value,
		priority: options?.priority,
		strategy: options?.strategy,
	};
}

export function surfaceLines(
	target: TargetRef,
	surface: ManagedSurfaceName,
	items: ReadonlyArray<string>,
	options?: {
		readonly position?: "start" | "end";
		readonly section?: string;
	},
): ManagedLinesSurfaceContribution {
	return {
		_tag: "ManagedLinesSurfaceContribution",
		target,
		surface,
		lines: items,
		position: options?.position,
		section: options?.section,
	};
}

export function surfaceDependencies(
	target: TargetRef,
	surface:
		| typeof projectSurfaceNames.rootPackageJson
		| "packageJson"
		| typeof packageManagedSurfaceNames.packageJson,
	items: ReadonlyArray<Dependency>,
): ManagedDependenciesSurfaceContribution {
	return {
		_tag: "ManagedDependenciesSurfaceContribution",
		target,
		surface,
		dependencies: items,
	};
}

export function surfaceScripts(
	target: TargetRef,
	surface:
		| typeof projectSurfaceNames.rootPackageJson
		| "packageJson"
		| typeof packageManagedSurfaceNames.packageJson,
	items: Record<string, string>,
): ManagedScriptsSurfaceContribution {
	return {
		_tag: "ManagedScriptsSurfaceContribution",
		target,
		surface,
		scripts: items,
	};
}

export function catalogFile(
	path: string,
	codec: Pick<CatalogFileContribution, "read" | "render">,
): CatalogFileContribution {
	return {
		_tag: "CatalogFileContribution",
		path,
		read: codec.read,
		render: codec.render,
	};
}

export function workspaceJson(
	surface: ProjectSurfaceName,
	derive: WorkspaceJsonContribution["derive"],
): WorkspaceJsonContribution {
	return { _tag: "WorkspaceJsonContribution", surface, derive };
}

export function moduleCapabilities<Capability extends CapabilityId>(
	target: ModuleTarget,
	capabilities: ReadonlyArray<Capability>,
): ModuleCapabilitiesContribution<Capability> {
	return {
		_tag: "ModuleCapabilitiesContribution",
		target,
		capabilities,
	};
}

type StarterGroupFile = LeafTextFileContribution & {
	readonly mergeKind?: never;
};

export function leafTextFile(
	target: TargetRef,
	path: string | SlotPath,
	content: string,
	options?: {
		readonly update?: FileUpdate;
		readonly generated?: boolean;
		readonly mergeKind?: never;
	},
): StarterGroupFile;

export function leafTextFile(
	target: TargetRef,
	path: string | SlotPath,
	content: string,
	options: {
		readonly update?: never;
		readonly generated?: boolean;
		readonly mergeKind: "yaml";
	},
): LeafTextFileContribution;

export function leafTextFile(
	target: TargetRef,
	path: string | SlotPath,
	content: string,
	options:
		| {
				readonly update?: FileUpdate;
				readonly generated?: boolean;
				readonly mergeKind?: never;
		  }
		| {
				readonly update?: never;
				readonly generated?: boolean;
				readonly mergeKind: "yaml";
		  } = {},
): LeafTextFileContribution {
	return {
		_tag: "LeafTextFileContribution",
		target,
		path,
		content,
		...(options.update === undefined ? {} : { update: options.update }),
		...(options.generated === true ? { generated: true } : {}),
		...(options.mergeKind === undefined
			? {}
			: { mergeKind: options.mergeKind }),
	};
}

export function derivedTextFile(
	path: string,
	render: DerivedTextFileContribution["render"],
	options: { readonly update?: FileUpdate } = {},
): DerivedTextFileContribution {
	return {
		_tag: "DerivedTextFileContribution",
		path,
		render,
		...(options.update === undefined ? {} : { update: options.update }),
	};
}

export function starterGroup(
	name: string,
	files: {
		readonly members: ReadonlyArray<StarterGroupFile>;
		readonly companions?: ReadonlyArray<StarterGroupFile>;
	},
): ReadonlyArray<LeafTextFileContribution> {
	const join = (
		file: StarterGroupFile,
		companion: boolean,
	): LeafTextFileContribution => ({
		...file,
		update: "starter",
		group: { name, companion },
	});

	return [
		...files.members.map((file) => join(file, false)),
		...(files.companions ?? []).map((file) => join(file, true)),
	];
}

export function resolveSlotPath(
	module: EnsuredModuleShape,
	path: SlotPath,
): Effect.Effect<string, SlotPathError> {
	const resolved = module.slots[path.slot];
	if (resolved !== undefined) return Effect.succeed(resolved);

	return Effect.fail(
		new SlotPathError({
			message: `Module Slot Missing: ${path.slot} in ${path.module}`,
			module: path.module,
			slot: path.slot,
		}),
	);
}

export interface DefinitionContext<Config> {
	readonly commandVersions: Readonly<Record<string, string>>;
	readonly config: Config;
	readonly frameworks: ReadonlyArray<FrameworkDefinition>;
}

type ContributionResult<Capability extends CapabilityId = CapabilityId> =
	| ReadonlyArray<Contribution<Capability>>
	| Promise<ReadonlyArray<Contribution<Capability>>>
	| Effect.Effect<
			ReadonlyArray<Contribution<Capability>>,
			GeneratorError,
			CommandProbe
	  >;

export interface AdapterModule {
	readonly config: AppConfig;
	readonly id: ModuleId;
	readonly root: string;
}

export interface AdapterContext<Config> {
	readonly config: Config;
	readonly framework: FrameworkDefinition;
	readonly module: AdapterModule;
	readonly slots: Slots;
}

export interface DependencyRef {
	readonly id: AddonId | TemplateId;
	readonly type: "addon" | "template";
}

export interface FrameworkDefinition<
	Id extends FrameworkId = FrameworkId,
	Slot extends string = string,
> {
	readonly _tag: "FrameworkDefinition";
	readonly buildOutputs: ReadonlyArray<string>;
	readonly clientEnvPrefix?: string;
	readonly configFile?: string;
	readonly id: Id;
	readonly ignoreDirs: ReadonlyArray<string>;
	readonly name: string;
	readonly sourceRoot: string;
	readonly slots: ReadonlyArray<Slot>;
	readonly tsconfigPreset: {
		readonly content: Record<string, unknown>;
		readonly name: string;
	};
}

export interface SourceRootDestination<Path extends string = string> {
	readonly _tag: "SourceRootDestination";
	readonly relativePath: Path;
}

export interface ModuleDestination<Path extends string = string> {
	readonly _tag: "ModuleDestination";
	readonly relativePath: Path;
}

export type TemplateAssetDestination =
	| SourceRootDestination
	| ModuleDestination;

export function inSourceRoot<const Path extends string>(
	relativePath: Path,
): SourceRootDestination<Path> {
	return { _tag: "SourceRootDestination", relativePath };
}

export function inModule<const Path extends string>(
	relativePath: Path,
): ModuleDestination<Path> {
	return { _tag: "ModuleDestination", relativePath };
}

export type RecipeVariants = Readonly<Record<string, AnyRecipe>>;

export interface SharedAssetDefinition<
	Name extends string = string,
	Recipe extends AnyRecipe = AnyRecipe,
	Destination extends TemplateAssetDestination = TemplateAssetDestination,
> {
	readonly _tag: "SharedAssetDefinition";
	readonly name: Name;
	readonly recipe: Recipe;
	readonly destination: Destination;
}

export interface VariantAssetDefinition<
	Name extends string = string,
	Destination extends TemplateAssetDestination = TemplateAssetDestination,
	Variants extends RecipeVariants = RecipeVariants,
> {
	readonly _tag: "VariantAssetDefinition";
	readonly name: Name;
	readonly destination: Destination;
	readonly variants: Variants;
}

export interface SlotAssetDefinition<
	Slot extends string = string,
	Variants extends RecipeVariants = RecipeVariants,
> {
	readonly _tag: "SlotAssetDefinition";
	readonly name: Slot;
	readonly slot: Slot;
	readonly variants: Variants;
}

export type TemplateAssetDefinition =
	| SharedAssetDefinition
	| VariantAssetDefinition
	| SlotAssetDefinition;

export function sharedAsset<
	const Name extends string,
	const Recipe extends AnyRecipe,
	const Destination extends TemplateAssetDestination,
>(
	name: Name,
	asset: {
		readonly recipe: Recipe;
		readonly destination: Destination;
	},
): SharedAssetDefinition<Name, Recipe, Destination> {
	return { _tag: "SharedAssetDefinition", name, ...asset };
}

export function variantAsset<
	const Name extends string,
	const Destination extends TemplateAssetDestination,
	const Variants extends RecipeVariants,
>(
	name: Name,
	asset: {
		readonly destination: Destination;
		readonly variants: Variants;
	},
): VariantAssetDefinition<Name, Destination, Variants> {
	return { _tag: "VariantAssetDefinition", name, ...asset };
}

export function slotAsset<
	const Slot extends string,
	const Variants extends RecipeVariants,
>(
	slot: Slot,
	asset: { readonly variants: Variants },
): SlotAssetDefinition<Slot, Variants> {
	return { _tag: "SlotAssetDefinition", name: slot, slot, ...asset };
}

export interface AddonAssetsDefinition<
	Addon extends AddonId = AddonId,
	Assets extends
		ReadonlyArray<TemplateAssetDefinition> = ReadonlyArray<TemplateAssetDefinition>,
> {
	readonly _tag: "AddonAssetsDefinition";
	readonly addon: Addon;
	readonly assets: Assets;
}

export function defineAddonAssets<
	const Addon extends AddonId,
	const Assets extends ReadonlyArray<TemplateAssetDefinition>,
>(declared: {
	readonly addon: Addon;
	readonly assets: Assets;
}): AddonAssetsDefinition<Addon, Assets> {
	return { _tag: "AddonAssetsDefinition", ...declared };
}

export type AssetRecipe<Asset extends TemplateAssetDefinition> =
	Asset extends SharedAssetDefinition
		? Asset["recipe"]
		: Asset extends VariantAssetDefinition | SlotAssetDefinition
			? Asset["variants"][keyof Asset["variants"]]
			: never;

export type AssetValues<Assets extends ReadonlyArray<TemplateAssetDefinition>> =
	RecipeValues<AssetRecipe<Assets[number]>>;

export interface RenderedRecipeAsset {
	readonly destination: string;
	readonly content: string;
}

function variantRecipe(
	variants: RecipeVariants,
	frameworkId: string,
): AnyRecipe | undefined {
	return Object.entries(variants).find(([id]) => id === frameworkId)?.[1];
}

function recipeForAsset(
	asset: TemplateAssetDefinition,
	frameworkId: string,
): AnyRecipe | undefined {
	return asset._tag === "SharedAssetDefinition"
		? asset.recipe
		: variantRecipe(asset.variants, frameworkId);
}

function destinationForAsset(
	asset: TemplateAssetDefinition,
	framework: FrameworkDefinition,
	slots?: Readonly<Record<string, string>>,
): string | undefined {
	if (asset._tag === "SlotAssetDefinition")
		return slots === undefined ? `slot:${asset.slot}` : slots[asset.slot];

	if (asset.destination._tag === "ModuleDestination")
		return asset.destination.relativePath;

	return framework.sourceRoot.length === 0
		? asset.destination.relativePath
		: `${framework.sourceRoot}/${asset.destination.relativePath}`;
}

function assetRecipes(
	asset: TemplateAssetDefinition,
): ReadonlyArray<AnyRecipe> {
	return asset._tag === "SharedAssetDefinition"
		? [asset.recipe]
		: Object.values(asset.variants);
}

function validateAssetVariants(
	group: AddonAssetsDefinition,
	asset: TemplateAssetDefinition,
	frameworks: ReadonlyArray<FrameworkDefinition>,
): void {
	if (asset._tag === "SharedAssetDefinition") return;

	for (const frameworkId of Object.keys(asset.variants)) {
		const framework = frameworks.find(({ id }) => id === frameworkId);
		if (framework === undefined)
			throw new RegistryError({
				reason: "recipe-framework-unknown",
				registryId: group.addon,
				subject: `${frameworkId}:${group.addon}`,
				addon: group.addon,
				framework: frameworkId,
			});

		if (
			asset._tag === "SlotAssetDefinition" &&
			!framework.slots.includes(asset.slot)
		)
			throw new RegistryError({
				reason: "recipe-slot-unknown",
				registryId: group.addon,
				subject: `${asset.slot}:${frameworkId}:${group.addon}`,
				addon: group.addon,
				framework: frameworkId,
				slot: asset.slot,
			});
	}
}

function destinationClaimKey(
	asset: TemplateAssetDefinition,
	framework: FrameworkDefinition,
	destination: string,
): string {
	return asset._tag === "SlotAssetDefinition"
		? `${framework.id}:\u0000${asset.slot}`
		: `${framework.id}:${destination}`;
}

export function validateAssetPlacement(
	groups: ReadonlyArray<AddonAssetsDefinition>,
	frameworks: ReadonlyArray<FrameworkDefinition>,
	verified: VerifiedRecipes,
): void {
	const known = new Set(verified.recipes);
	const destinations = new Set<string>();
	for (const group of groups)
		for (const asset of group.assets) {
			validateAssetVariants(group, asset, frameworks);

			const unverified = assetRecipes(asset).find(
				(recipe) => !known.has(recipe),
			);

			if (unverified !== undefined)
				throw new RegistryError({
					reason: "recipe-unverified",
					registryId: group.addon,
					subject: `${unverified.path}:${group.addon}`,
					addon: group.addon,
					template: unverified.path,
				});

			for (const framework of frameworks) {
				if (recipeForAsset(asset, framework.id) === undefined) continue;

				const destination = destinationForAsset(asset, framework);
				if (destination === undefined) continue;

				const destinationKey = destinationClaimKey(
					asset,
					framework,
					destination,
				);

				if (destinations.has(destinationKey))
					throw new RegistryError({
						reason: "recipe-destination-collision",
						registryId: group.addon,
						subject: destinationKey,
						addon: group.addon,
						framework: framework.id,
						destination,
					});

				destinations.add(destinationKey);
			}
		}
}

export function renderAsset<
	const Addon extends AddonId,
	const Assets extends ReadonlyArray<TemplateAssetDefinition>,
>(
	group: AddonAssetsDefinition<Addon, Assets>,
	asset: Assets[number],
	framework: FrameworkDefinition,
	rendering: {
		readonly source: TemplateSource;
		readonly values: AssetValues<Assets> & Readonly<Record<string, string>>;
		readonly slots: Readonly<Record<string, string>>;
	},
): RenderedRecipeAsset {
	const recipe = recipeForAsset(asset, framework.id);
	if (recipe === undefined)
		throw new Error(
			`Recipe Variant Missing: ${asset.name} for ${framework.id} (${group.addon})`,
		);

	const destination = destinationForAsset(asset, framework, rendering.slots);
	if (destination === undefined) {
		const slot = asset._tag === "SlotAssetDefinition" ? asset.slot : "unknown";
		throw new Error(
			`Recipe Slot Missing: ${slot} for ${asset.name} (${group.addon})`,
		);
	}

	return {
		destination,
		content: rendering.source.renderLoose(recipe, rendering.values),
	};
}

export interface AdapterDefinition<
	Config,
	Addon extends AddonId = AddonId,
	Framework extends FrameworkId = FrameworkId,
> {
	readonly _tag: "AdapterDefinition";
	readonly addon: Addon;
	readonly framework: Framework;
	readonly requiredSlots: ReadonlyArray<string>;
	readonly contribute: (context: AdapterContext<Config>) => ContributionResult;
}

export interface TemplateDefinition<
	Config,
	Id extends TemplateId = TemplateId,
	Framework extends FrameworkId = FrameworkId,
> {
	readonly _tag: "TemplateDefinition";
	readonly id: Id;
	readonly framework: Framework;
	readonly name: string;
	readonly version: number;
	readonly category: GeneratorCategory;
	readonly dependencies: ReadonlyArray<DependencyRef>;
	readonly when: (config: Config) => boolean;
	readonly contribute: (
		context: DefinitionContext<Config>,
	) => ContributionResult;
}

export interface AddonSwitching {
	readonly reformat: {
		readonly bin: string;
		readonly args: ReadonlyArray<string>;
	};
}

export interface AddonDefinition<
	Config,
	Id extends AddonId = AddonId,
	Framework extends FrameworkId = FrameworkId,
	Capability extends CapabilityId = CapabilityId,
> {
	readonly _tag: "AddonDefinition";
	readonly id: Id;
	readonly name: string;
	readonly version: string;
	readonly category: GeneratorCategory;
	readonly exclusive: boolean;
	readonly switching?: AddonSwitching;
	readonly importOrder?: ImportOrder;
	readonly dependencies: ReadonlyArray<DependencyRef>;
	readonly targetMode: TargetMode;
	readonly target?: (
		config: Config,
		module: AppConfig | PackageConfig,
	) => boolean;
	readonly compatibility?: Compatibility<Framework, Capability>;
	readonly when: (config: Config) => boolean;
	readonly contribute: (
		context: DefinitionContext<Config>,
	) => ContributionResult<Capability>;
}

export interface DefinitionRegistry<Config, Input = Config> {
	readonly adapters: ReadonlyArray<AdapterDefinition<Config>>;
	readonly frameworks: ReadonlyArray<FrameworkDefinition>;
	readonly templates: ReadonlyArray<TemplateDefinition<Config>>;
	readonly addons: ReadonlyArray<AddonDefinition<Config>>;
	readonly recipes: VerifiedRecipes;
	readonly assets: ReadonlyArray<AddonAssetsDefinition>;
	readonly resolveConfig: (input: Input) => Config;
}

export function defineFramework<
	const Id extends FrameworkId,
	const Slots extends ReadonlyArray<string>,
>(framework: {
	readonly buildOutputs: ReadonlyArray<string>;
	readonly clientEnvPrefix?: string;
	readonly configFile?: string;
	readonly id: Id;
	readonly ignoreDirs: ReadonlyArray<string>;
	readonly name: string;
	readonly sourceRoot: string;
	readonly slots: Slots;
	readonly tsconfigPreset: {
		readonly content: Record<string, unknown>;
		readonly name: string;
	};
}): FrameworkDefinition<Id, Slots[number]> {
	return { _tag: "FrameworkDefinition", ...framework };
}

export function defineAdapter<
	Config,
	const Addon extends AddonId = AddonId,
	const Framework extends FrameworkId = FrameworkId,
>(adapter: {
	readonly addon: Addon;
	readonly framework: Framework;
	readonly requiredSlots?: ReadonlyArray<string>;
	readonly contribute: (context: AdapterContext<Config>) => ContributionResult;
}): AdapterDefinition<Config, Addon, Framework> {
	return {
		_tag: "AdapterDefinition",
		...adapter,
		requiredSlots: adapter.requiredSlots ?? [],
	};
}

export function defineTemplate<
	Config,
	const Id extends TemplateId = TemplateId,
	const Framework extends FrameworkId = FrameworkId,
>(template: {
	readonly id: Id;
	readonly framework: Framework;
	readonly name: string;
	readonly version: number;
	readonly category: GeneratorCategory;
	readonly dependencies?: ReadonlyArray<DependencyRef>;
	readonly when: (config: Config) => boolean;
	readonly contribute: (
		context: DefinitionContext<Config>,
	) => ContributionResult;
}): TemplateDefinition<Config, Id, Framework> {
	return {
		_tag: "TemplateDefinition",
		dependencies: template.dependencies ?? [],
		...template,
	};
}

export function defineAddon<
	Config,
	const Id extends AddonId = AddonId,
	const Framework extends FrameworkId = FrameworkId,
	const Capability extends CapabilityId = CapabilityId,
>(addon: {
	readonly id: Id;
	readonly name: string;
	readonly version: string;
	readonly category: GeneratorCategory;
	readonly exclusive: boolean;
	readonly switching?: AddonSwitching;
	readonly importOrder?: ImportOrder;
	readonly dependencies?: ReadonlyArray<DependencyRef>;
	readonly targetMode: TargetMode;
	readonly target?: (
		config: Config,
		module: AppConfig | PackageConfig,
	) => boolean;
	readonly compatibility?: Compatibility<Framework, Capability>;
	readonly when: (config: Config) => boolean;
	readonly contribute: (
		context: DefinitionContext<Config>,
	) => ContributionResult<Capability>;
}): AddonDefinition<Config, Id, Framework, Capability> {
	return {
		_tag: "AddonDefinition",
		dependencies: addon.dependencies ?? [],
		...addon,
	};
}

type RegistryDefinitionInput<Config> = {
	readonly adapters?: ReadonlyArray<AdapterDefinition<Config>>;
	readonly frameworks: ReadonlyArray<FrameworkDefinition>;
	readonly templates: ReadonlyArray<TemplateDefinition<Config>>;
	readonly addons: ReadonlyArray<AddonDefinition<Config>>;
} & (
	| {
			readonly recipes?: undefined;
			readonly assets?: undefined;
			readonly templateSource?: undefined;
	  }
	| {
			readonly recipes: ReadonlyArray<AnyRecipe>;
			readonly assets: ReadonlyArray<AddonAssetsDefinition>;
			readonly templateSource: TemplateSource;
	  }
);

export function defineRegistry<Config>(
	registry: RegistryDefinitionInput<Config>,
): DefinitionRegistry<Config> {
	const adapters = registry.adapters ?? [];

	const validateUniqueIds = (
		kind: "Addon" | "Framework" | "Template",
		entries: ReadonlyArray<{ readonly id: string }>,
	) => {
		const ids = new Set<string>();
		for (const entry of entries) {
			if (ids.has(entry.id))
				throw new RegistryError({
					reason: "duplicate",
					registryId: entry.id,
					subject: entry.id,
					kind,
				});

			ids.add(entry.id);
		}
	};

	validateUniqueIds("Addon", registry.addons);
	validateUniqueIds("Framework", registry.frameworks);
	validateUniqueIds("Template", registry.templates);

	for (const framework of registry.frameworks) {
		const uniqueSlots = new Set(framework.slots);
		const hasEmptySlot = framework.slots.some((slot) => slot.length === 0);
		if (
			framework.slots.length === 0 ||
			hasEmptySlot ||
			uniqueSlots.size !== framework.slots.length
		)
			throw new RegistryError({
				reason: "framework-slots-invalid",
				registryId: framework.id,
				subject: framework.id,
			});
	}

	const addonIds = new Set(registry.addons.map((addon) => addon.id));
	const frameworkIds = new Set(
		registry.frameworks.map((framework) => framework.id),
	);

	const adapterKeys = new Set<string>();
	for (const adapter of adapters) {
		const key = `${adapter.addon}:${adapter.framework}`;
		if (adapterKeys.has(key))
			throw new RegistryError({
				reason: "adapter-duplicate",
				registryId: key,
				subject: key,
			});

		if (!addonIds.has(adapter.addon))
			throw new RegistryError({
				reason: "adapter-addon-missing",
				registryId: key,
				subject: adapter.addon,
			});

		if (!frameworkIds.has(adapter.framework))
			throw new RegistryError({
				reason: "adapter-framework-missing",
				registryId: key,
				subject: adapter.framework,
			});

		const framework = registry.frameworks.find(
			(entry) => entry.id === adapter.framework,
		);

		const invalidSlot = adapter.requiredSlots.find(
			(slot) => !framework?.slots.includes(slot),
		);

		if (invalidSlot)
			throw new RegistryError({
				reason: "adapter-slot-missing",
				registryId: key,
				subject: `${key}:${invalidSlot}`,
			});

		adapterKeys.add(key);
	}

	const recipes: VerifiedRecipes =
		registry.recipes === undefined
			? { recipes: [], literals: new Set() }
			: registry.templateSource.verify(registry.recipes);

	const assets = registry.assets ?? [];
	validateAssetPlacement(assets, registry.frameworks, recipes);

	return {
		adapters,
		frameworks: registry.frameworks,
		templates: registry.templates,
		addons: registry.addons,
		recipes,
		assets,
		resolveConfig: (input) => input,
	};
}

function templateMatches<Config>(
	expected: TemplateRef,
	template: TemplateDefinition<Config>,
): boolean {
	return expected.id === template.id && expected.version === template.version;
}

function packageHasRequiredSlots(
	module: PackageConfig,
	requiredSlots: ReadonlyArray<PackageSlotName>,
): boolean {
	return requiredSlots.every((slot) => slot in module.slots);
}

function packageHasCapabilities(
	module: PackageConfig,
	requiredCapabilities: ReadonlyArray<CapabilityId>,
): boolean {
	const capabilities = new Set(module.capabilities ?? []);
	return requiredCapabilities.every((capability) =>
		capabilities.has(capability),
	);
}

export function deriveAddonFrameworks<Config>(
	addon: AddonDefinition<Config>,
	adapters: ReadonlyArray<AdapterDefinition<Config>> = [],
): ReadonlyArray<FrameworkId> | undefined {
	const appCompatibility = addon.compatibility?.app;
	if (appCompatibility && appCompatibility.frameworks === undefined)
		return undefined;

	const declaredFrameworks = appCompatibility?.frameworks;
	const frameworks: FrameworkId[] = [];
	for (const framework of declaredFrameworks ?? [])
		if (!frameworks.includes(framework)) frameworks.push(framework);

	for (const adapter of adapters)
		if (adapter.addon === addon.id && !frameworks.includes(adapter.framework))
			frameworks.push(adapter.framework);

	return frameworks.length > 0 || declaredFrameworks !== undefined
		? frameworks
		: undefined;
}

export function addonDeclaresFramework<Config>(
	addon: AddonDefinition<Config>,
	frameworkId: FrameworkId,
): boolean {
	const appCompatibility = addon.compatibility?.app;
	return (
		appCompatibility !== undefined &&
		(appCompatibility.frameworks === undefined ||
			appCompatibility.frameworks.includes(frameworkId))
	);
}

export function isAddonCompatibleWithModule<Config>(
	addon: AddonDefinition<Config>,
	module: AppConfig | PackageConfig,
	frameworks: ReadonlyArray<FrameworkDefinition> = [],
	adapters: ReadonlyArray<AdapterDefinition<Config>> = [],
): boolean {
	if (
		module.type === "app" &&
		adapters.some(
			(adapter) =>
				adapter.addon === addon.id && adapter.framework === module.framework,
		)
	)
		return true;

	const compatibility = addon.compatibility;
	if (!compatibility)
		return deriveAddonFrameworks(addon, adapters) === undefined;

	if (module.type === "app") {
		const appCompatibility = compatibility.app;
		if (!appCompatibility || !addonDeclaresFramework(addon, module.framework))
			return false;

		if (
			appCompatibility.templates &&
			!appCompatibility.templates.some(
				(template) =>
					template.id === module.template.id &&
					template.version === module.template.version,
			)
		)
			return false;

		if (appCompatibility.requiredSlots) {
			const framework = frameworks.find(
				(definition) => definition.id === module.framework,
			);

			const hasRequiredSlots = framework
				? appCompatibility.requiredSlots.every((slot) =>
						framework.slots.includes(slot),
					)
				: appCompatibility.requiredSlots.every((slot) => slot in module.slots);

			if (!hasRequiredSlots) return false;
		}

		return true;
	}

	const packageCompatibility = compatibility.package;
	if (!packageCompatibility) return false;

	if (
		packageCompatibility.capabilities &&
		!packageHasCapabilities(module, packageCompatibility.capabilities)
	)
		return false;

	if (
		packageCompatibility.requiredSlots &&
		!packageHasRequiredSlots(module, packageCompatibility.requiredSlots)
	)
		return false;

	return true;
}

export function validateAddonAgainstSelection<Config>(
	addon: AddonDefinition<Config>,
	framework: FrameworkDefinition | undefined,
	template: TemplateDefinition<Config> | undefined,
	adapters: ReadonlyArray<AdapterDefinition<Config>> = [],
): Effect.Effect<void, GeneratorError> {
	const addonAdapters = adapters.filter(
		(adapter) => adapter.addon === addon.id,
	);

	if (addonAdapters.length > 0) {
		if (!framework)
			return Effect.fail(
				new GeneratorError({
					generatorId: addon.id,
					reason: "framework-template-required",
					generatorName: addon.name,
				}),
			);

		if (addonAdapters.some((adapter) => adapter.framework === framework.id))
			return Effect.void;
	}

	const compatibility = addon.compatibility;
	if (!compatibility?.app)
		return addonAdapters.length > 0 &&
			compatibility?.package === undefined &&
			framework
			? Effect.fail(
					new GeneratorError({
						generatorId: addon.id,
						reason: "framework-not-supported-yet",
						generatorName: addon.name,
						frameworkName: framework.name,
					}),
				)
			: Effect.void;

	if (!framework || !template)
		return Effect.fail(
			new GeneratorError({
				generatorId: addon.id,
				reason: "framework-template-required",
				generatorName: addon.name,
			}),
		);

	if (!addonDeclaresFramework(addon, framework.id))
		return Effect.fail(
			new GeneratorError({
				generatorId: addon.id,
				reason: "framework-not-supported",
				generatorName: addon.name,
				frameworkName: framework.name,
			}),
		);

	if (
		compatibility.app.templates &&
		!compatibility.app.templates.some((expected) =>
			templateMatches(expected, template),
		)
	)
		return Effect.fail(
			new GeneratorError({
				generatorId: addon.id,
				reason: "selected-template-not-supported",
				generatorName: addon.name,
				frameworkName: framework.name,
			}),
		);

	if (
		compatibility.app.requiredSlots &&
		!compatibility.app.requiredSlots.every((slot) =>
			framework.slots.includes(slot),
		)
	) {
		const missingSlots = compatibility.app.requiredSlots.filter(
			(slot) => !framework.slots.includes(slot),
		);

		return Effect.fail(
			new GeneratorError({
				generatorId: addon.id,
				reason: "required-slots-missing",
				generatorName: addon.name,
				frameworkName: framework.name,
				missingSlots,
			}),
		);
	}

	return Effect.void;
}

export function validateAdapterAgainstModule<Config>(
	addon: AddonDefinition<Config>,
	adapter: AdapterDefinition<Config>,
	module: AdapterModule,
	framework: FrameworkDefinition,
): Effect.Effect<void, GeneratorError> {
	const missingSlots = adapter.requiredSlots.filter(
		(slot) => !(slot in module.config.slots),
	);

	if (missingSlots.length === 0) return Effect.void;

	return Effect.fail(
		new GeneratorError({
			generatorId: addon.id,
			reason: "required-slots-missing",
			generatorName: addon.name,
			frameworkName: framework.name,
			missingSlots,
		}),
	);
}
