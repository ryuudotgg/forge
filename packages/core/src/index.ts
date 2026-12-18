export {
	type AddonDetails,
	type AddonRequest,
	inspectAddons,
} from "./addon-import";
export {
	type AdoptionChanges,
	adoptedCiScripts,
	adoptedProject,
	githubCiPaths,
	isAdoptedAddon,
	planAdoption,
	readAdoption,
	vscodePaths,
} from "./adoption";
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
	PlannedMove,
	ResolutionPolicy,
	StarterRelease,
} from "./apply";
export { Apply, describeConflictValue } from "./apply";
export type { PreviewDiff } from "./apply/preview-diff";
export type {
	AdapterContext,
	AdapterDefinition,
	AdapterModule,
	AddonAssetsDefinition,
	AddonDefinition,
	AddonId,
	AssetValues,
	CapabilityId,
	Contribution,
	DefinitionRegistry,
	DependencyRef,
	DerivedTextFileContribution,
	EnsuredModuleTarget,
	FrameworkDefinition,
	FrameworkId,
	ManagedDependenciesSurfaceContribution,
	ManagedLinesSurfaceContribution,
	ManagedScriptsSurfaceContribution,
	ManagedSurfaceName,
	ModuleDestination,
	ModuleTarget,
	PlannedProject,
	PlannedProjectModule,
	ProjectTarget,
	RenderedRecipeAsset,
	ResolvedModuleTarget,
	SharedAssetDefinition,
	SlotAssetDefinition,
	SlotPath,
	SourceRootDestination,
	StarterGroup,
	TargetMode,
	TemplateAssetDefinition,
	TemplateDefinition,
	TemplateRef,
	VariantAssetDefinition,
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
	projectTarget,
	renderAsset,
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
	variantAsset,
	workspaceJson,
} from "./authoring";
export type { WorkspaceCatalogEntry } from "./catalog";
export { CliVersion, compareCliVersions } from "./cli-version";
export { CommandProbe, readPersistedCommandVersions } from "./command";
export type {
	AppConfig,
	DiscoveredModule,
	ModuleId,
	PackageConfig,
} from "./config";
export { ConfigStore, GITIGNORED_MODULE_DIRS } from "./config";
export { detachFile } from "./detach";
export { doctorEnvironment } from "./doctor/environment";
export { type Finding, finding } from "./doctor/finding";
export { doctorPackages } from "./doctor/packages";
export { doctorState } from "./doctor/state";
export type {
	EnvironmentCheck,
	PackageManager,
	PackageManagerId,
	Runtime,
} from "./environment";
export {
	checkPackageManager,
	checkRuntime,
	isPackageManager,
	packageManagerCommand,
	packageManagerExecCommand,
	packageManagerInstallCommand,
	packageManagers,
	runtimeCommand,
	runtimes,
} from "./environment";
export {
	ApplyRefused,
	CommandInterrupted,
	CommandProbeError,
	commandLabel,
	ForgeError,
	LockfileMissing,
	ManifestMissing,
	OlderCli,
	Refusal,
	SubprocessError,
	THIRD_PARTY_REGISTRIES_MESSAGE,
	UnknownStateVersion,
	UnsupportedRegistries,
} from "./errors";
export { formatJson } from "./format/json";
export type { ReferenceHit, ReferenceToken } from "./git";
export {
	GitError,
	referenceHits,
	trackedFiles,
	trackedReferenceHits,
	workingTreeStatus,
} from "./git";
export { type InspectedFile, inspectProject } from "./inspect";
export { formatSchemaError } from "./json";
export { CoreLive, NativeRealPath } from "./layer";
export { mergeJson } from "./merge/json";
export { parseJsonDocument } from "./merge/json-document";
export type { CatalogMode, Dependency } from "./operations";
export type {
	InstalledPlanningSeed,
	PlannedFile,
	ProjectPlan,
} from "./planner";
export { Planner } from "./planner";
export { PROJECT_LOCK_PATH, ProjectLock } from "./project-lock";
export type {
	AnyRecipe,
	RecipeDefinition,
	SpanMarker,
	TemplateSource,
	TokenMarker,
} from "./recipe";
export {
	defineRecipe,
	leftoverMarkers,
	marker,
	templateSource,
} from "./recipe";
export type { DirectoryMove } from "./relocation";
export { moveModules, sourcePath } from "./relocation";
export { Renderer } from "./renderer";
export { State } from "./state";
export type {
	InstallRecord,
	Lockfile,
	Manifest,
	StateBundle,
} from "./state-format";
export {
	LockfileSchema,
	ManifestSchema,
	runConfigKeys,
} from "./state-format";
export { LONG_RUNNING_TIMEOUT_MS, Subprocess } from "./subprocess";
