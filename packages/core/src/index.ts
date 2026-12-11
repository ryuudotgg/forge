export type {
	ApplyConflict,
	ApplyOptions,
	ApplyPlan,
	ApplyRefusal,
	ApplyResolution,
	ApplyResult,
	ConflictResolution,
	DeclinedChange,
	DepartingAddons,
	DroppedEdit,
	FormatApplyErrorOptions,
	PlannedWrite,
	ResolutionFlag,
	ResolutionPolicy,
	StarterRelease,
} from "./apply";
export {
	Apply,
	describeConflictValue,
	formatApplyError,
	isUserOwnedEnv,
} from "./apply";
export type {
	AdapterContext,
	AdapterDefinition,
	AdapterModule,
	AddonDefinition,
	AddonId,
	AddonSwitching,
	AppCompatibility,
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
	ReadTemplate,
	RecipeMarkerValues,
	RenderedRecipeAsset,
	RenderRecipeValues,
	RequiredMarker,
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
	TemplateMarker,
	TemplateRecipeDefinition,
	TemplateRef,
	ToggleInlineMarker,
	ToggleLineMarker,
	VariantAssetDefinition,
	WorkspaceJsonContribution,
} from "./authoring";
export {
	addonDeclaresFramework,
	catalogFile,
	defineAdapter,
	defineAddon,
	defineFramework,
	defineRegistry,
	defineTemplate,
	defineTemplateRecipe,
	deriveAddonFrameworks,
	derivedTextFile,
	ensureAppModule,
	ensuredModuleTarget,
	ensurePackageModule,
	inModule,
	inSourceRoot,
	interpolate,
	isAddonCompatibleWithModule,
	leafTextFile,
	marker,
	moduleCapabilities,
	moduleTarget,
	packageManagedSurfaceNames,
	packageSlotNames,
	projectSurfaceNames,
	projectTarget,
	renderRecipeAsset,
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
	validateTemplateRecipes,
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
