export type {
	ApplyChanges,
	ApplyConflict,
	ApplyOptions,
	ApplyPlan,
	ApplyPreview,
	ApplyRefusal,
	ApplyResolution,
	ApplyResult,
	ConflictResolution,
	DeclinedChange,
	DepartingAddons,
	DroppedEdit,
	FormatApplyErrorOptions,
	PlannedMove,
	PlannedWrite,
	ResolutionFlag,
	ResolutionPolicy,
	StarterRelease,
} from "./apply";
export {
	Apply,
	commandWithResolution,
	describeConflictValue,
	formatApplyError,
	isResolvableApplyError,
	isUserOwnedEnv,
} from "./apply";
export type {
	AdapterContext,
	AdapterDefinition,
	AdapterModule,
	AddonAssetsDefinition,
	AddonDefinition,
	AddonId,
	AddonSwitching,
	AppCompatibility,
	AssetRecipe,
	AssetValues,
	CapabilityId,
	CatalogFileContribution,
	Compatibility,
	Contribution,
	DefinitionRegistry,
	DependencyRef,
	DerivedTextFileContribution,
	EnsuredModuleTarget,
	EnsureModuleContribution,
	FileUpdate,
	FrameworkDefinition,
	FrameworkId,
	GeneratorCategory,
	LeafTextFileContribution,
	ManagedDependenciesSurfaceContribution,
	ManagedJsonSurfaceContribution,
	ManagedLinesSurfaceContribution,
	ManagedScriptsSurfaceContribution,
	ManagedSurfaceName,
	ManagedTextSurfaceContribution,
	ModuleCapabilitiesContribution,
	ModuleDestination,
	ModuleTarget,
	PackageCompatibility,
	PackageManagedSurfaceName,
	PackageSlotName,
	PackageSurfaceName,
	PlannedProject,
	PlannedProjectModule,
	PlannedStarterGroup,
	ProjectSurfaceName,
	ProjectTarget,
	RecipeVariants,
	RenderedRecipeAsset,
	ResolvedModuleTarget,
	SharedAssetDefinition,
	SlotAssetDefinition,
	SlotPath,
	SourceRootDestination,
	StarterGroup,
	TargetMode,
	TemplateAssetDefinition,
	TemplateAssetDestination,
	TemplateDefinition,
	TemplateId,
	TemplateRef,
	VariantAssetDefinition,
	WorkspaceJsonContribution,
} from "./authoring";
export {
	addonDeclaresFramework,
	catalogFile,
	defineAdapter,
	defineAddon,
	defineAddonAssets,
	defineFramework,
	defineRegistry,
	defineTemplate,
	deriveAddonFrameworks,
	derivedTextFile,
	ensureAppModule,
	ensuredModuleTarget,
	ensurePackageModule,
	inModule,
	inSourceRoot,
	isAddonCompatibleWithModule,
	leafTextFile,
	moduleCapabilities,
	moduleTarget,
	packageManagedSurfaceNames,
	packageSlotNames,
	projectSurfaceNames,
	projectTarget,
	renderAsset,
	resolveSlotPath,
	SlotPathError,
	selectedModuleTarget,
	sharedAsset,
	slotAsset,
	slotPath,
	starterGroup,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceScripts,
	surfaceText,
	templateModuleTarget,
	validateAdapterAgainstModule,
	validateAddonAgainstSelection,
	validateAssetPlacement,
	variantAsset,
	workspaceJson,
} from "./authoring";
export type { WorkspaceCatalogEntry, WorkspaceDependencies } from "./catalog";
export { CliVersion, compareCliVersions } from "./cli-version";
export { CommandProbe, readPersistedCommandVersions } from "./command";
export type {
	AppConfig,
	Config,
	DiscoveredModule,
	ModuleId,
	PackageConfig,
	Slots,
	Template,
} from "./config";
export {
	AppConfigSchema,
	ConfigSchema,
	ConfigStore,
	GITIGNORED_MODULE_DIRS,
	ModuleIdSchema,
	PackageConfigSchema,
	SlotsSchema,
	TemplateSchema,
} from "./config";
export type {
	EnvironmentCheck,
	PackageManager,
	PackageManagerId,
	Runtime,
} from "./environment";
export {
	checkPackageManager,
	checkRuntime,
	dependencyFormatFor,
	Environment,
	isPackageManager,
	packageManagerCommand,
	packageManagerExecCommand,
	packageManagerInstallCommand,
	packageManagers,
	runtimeCommand,
	runtimes,
} from "./environment";
export {
	ApplyError,
	ApplyErrors,
	ApplyRefusalReason,
	CommandProbeError,
	commandLabel,
	DiscoveryError,
	DuplicateModuleIdError,
	GeneratorError,
	ModuleConfigError,
	ModuleIdGenerationError,
	PlannerError,
	PlannerErrors,
	ProjectLockError,
	Refusal,
	RegistryError,
	RegistryErrors,
	RendererError,
	StateError,
	StateErrors,
	SubprocessError,
	THIRD_PARTY_REGISTRIES_MESSAGE,
} from "./errors";
export type { FormatJsonOptions } from "./format/json";
export { formatJson } from "./format/json";
export type { ReferenceHit, ReferenceToken, WorkingTreeStatus } from "./git";
export {
	GitError,
	referenceHits,
	trackedFiles,
	trackedReferenceHits,
	workingTreeStatus,
} from "./git";
export { hashContentHex } from "./hash";
export type { FormattedSchemaIssue } from "./json";
export {
	decodeJsonString,
	formatSchemaError,
	formatSchemaIssues,
} from "./json";
export { CoreLive } from "./layer";
export { envResidue, threeWayMergeEnv } from "./merge/env";
export type { JsonMergeResult, MergeJsonOptions } from "./merge/json";
export {
	deepMerge,
	formatJsonPath,
	jsonResidue,
	mergeJson,
	threeWayMergeJson,
} from "./merge/json";
export { parseJsonDocument } from "./merge/json-document";
export type { LineMergeConflict, LineMergeResult } from "./merge/lines";
export {
	appendLines,
	parseSections,
	sectionResidue,
	threeWayMergeLines,
	threeWayMergeSections,
} from "./merge/lines";
export { type MergeYamlOptions, threeWayMergeYaml } from "./merge/yaml";
export type {
	CatalogMode,
	Dependency,
	DependencyFormat,
	FilePath,
} from "./operations";
export {
	defaultDependencyFormat,
	dependencyValue,
	filePath,
} from "./operations";
export type {
	InstalledPlanningSeed,
	PlannedFile,
	ProjectPlan,
} from "./planner";
export { Planner } from "./planner";
export type { LockAcquisition, LockHolder } from "./project-lock";
export { PROJECT_LOCK_PATH, ProjectLock } from "./project-lock";
export type {
	AnyRecipe,
	CarriesOwnToken,
	DeclaredRecipe,
	Exactly,
	MarkerToken,
	MarkerValues,
	RecipeDefinition,
	RecipeMarker,
	RecipeMarkers,
	RecipeValues,
	RenderRecipe,
	RequiredMarkers,
	SpanMarker,
	TemplateFiles,
	TemplateSource,
	TokenMarker,
	VerifiedRecipes,
} from "./recipe";
export {
	defineRecipe,
	leftoverMarkers,
	marker,
	templateSource,
} from "./recipe";
export type { DirectoryMove } from "./relocation";
export { moveModules, sourcePath } from "./relocation";
export type {
	ModuleBucketTarget,
	ProjectBucketTarget,
	RenderBucket,
	RenderedArtifact,
	SurfaceRenderContribution,
} from "./renderer";
export { Renderer } from "./renderer";
export type { ImportOrder } from "./sort/imports";
export type { ArtifactIndex } from "./state";
export { buildArtifactIndex, State } from "./state";
export type {
	ArtifactBase,
	ArtifactMergeKind,
	FileMergeKind,
	InstallRecord,
	InstallTarget,
	Lockfile,
	LockfileArtifact,
	LockfileArtifactKind,
	Manifest,
	ModuleRecord,
	StateBundle,
	SurfaceMergeKind,
} from "./state-format";
export {
	defaultLockfile,
	defaultManifest,
	encodeManifest,
	LockfileSchema,
	ManifestSchema,
} from "./state-format";
export type {
	SubprocessInput,
	SubprocessOutputMode,
	SubprocessResult,
} from "./subprocess";
export {
	LONG_RUNNING_TIMEOUT_MS,
	PROBE_MAX_OUTPUT_BYTES,
	PROBE_TIMEOUT_MS,
	Subprocess,
} from "./subprocess";
