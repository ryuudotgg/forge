export { default as trpc } from "./api/trpc";
export {
	type ApiHost,
	type ApiHostConsumer,
	apiHostError,
	apiHostFramework,
	resolveApiHost,
	rpcConsumer,
	rpcProviderError,
} from "./api-host";
export { default as betterAuth } from "./auth/better-auth";
export {
	type AuthChoice,
	authChoice,
	authChoiceChangesSchema,
	authChoiceLabel,
	configWithAuthChoice,
	hasAuthChoice,
} from "./auth/choices";
export {
	authEmailMethods,
	authPasskeyIssue,
	resolveAuthMethods,
} from "./auth/methods";
export {
	authPluginRequirement,
	authPluginRequirementMessage,
	resolveAuthPlugins,
	twoFactorSkippedMessage,
	twoFactorSkippingMethods,
	unmetAuthPluginRequirements,
} from "./auth/plugins";
export { workosIssue } from "./auth/workos";
export type {
	AddonCatalogEntry,
	CatalogEntry,
	CatalogKind,
	FrameworkCatalogEntry,
	TemplateCatalogEntry,
} from "./catalog";
export {
	catalog,
	getCatalogEntry,
	listCatalogEntries,
	listVisibleAddons,
} from "./catalog";
export type {
	AuthenticationProvider,
	AuthMethod,
	AuthPlugin,
	Catalogs,
	Database,
	DatabaseProvider,
	DesktopFramework,
	EmailProvider,
	ForgeConfig,
	Linter,
	MobileFramework,
	NativeStyleFramework,
	OptionalAddon,
	Orm,
	Platform,
	RpcProvider,
	StyleFramework,
	UiLibrary,
	WebFramework,
} from "./config";
export {
	addonConfigBindings,
	authenticationProviders,
	authMethods,
	authPlugins,
	catalogs,
	configWithInstall,
	configWithoutInstall,
	configWithSwitch,
	databaseProviders,
	databases,
	desktopFrameworks,
	emailProviders,
	hasAddon,
	type InstallChange,
	installChange,
	linters,
	mobileFrameworks,
	nativeStyleFrameworks,
	optionalAddons,
	orms,
	platforms,
	projectRuntimes,
	recommendedAddons,
	rpcProviders,
	styleFrameworks,
	uiLibraries,
	webFrameworks,
	withAddon,
	withoutAddon,
} from "./config";
export {
	type AnyConfigField,
	type ChoiceTable,
	type ConfigField,
	type ConfigFlag,
	type CreateConfig,
	type CreateFields,
	type CreateInput,
	type CreateKey,
	configField,
	createConfigJsonSchema,
	createConfigSchema,
	createFields,
	createInputSchema,
	createKeys,
	forgeConfigSchema,
	isCreateKey,
	type NoneRule,
	noneInput,
	packageManagerChoices,
	packageNameIssue,
	projectNameIssue,
	projectPathIssue,
	runKeys,
} from "./config-schema";
export type {
	DatabaseProviderProfile,
	DrizzleDriver,
	DrizzleSupport,
	PrismaSupport,
	ProviderEnvVar,
} from "./data/providers";
export {
	databaseProviderIdsFor,
	localMysql,
	localPostgres,
	localSqlite,
	postgresProviderIds,
	postgresProviderIdsFor,
	resolveDatabaseProvider,
} from "./data/providers";
export { default as expo, expoFramework } from "./frameworks/expo";
export { default as nextjs, nextjsFramework } from "./frameworks/nextjs";
export {
	default as reactRouter,
	reactRouterFramework,
} from "./frameworks/react-router";
export {
	default as tanstackRouter,
	tanstackRouterFramework,
} from "./frameworks/tanstack-router";
export {
	default as tanstackStart,
	tanstackStartFramework,
} from "./frameworks/tanstack-start";
export { default as biome } from "./linters/biome";
export { default as oxc } from "./linters/oxc";
export { missingLocalKeys } from "./module-environment";
export {
	secondaryClientOrigins,
	standaloneBackendDevPort,
	standaloneBackendInPlay,
	webDevPort,
} from "./origins";
export { default as drizzle } from "./orm/drizzle";
export { default as prisma } from "./orm/prisma";
export { pmRunIn } from "./pm";
export {
	AddonNotFoundError,
	backends,
	builtins,
	findRemovalBlockers,
	loadAddonDefinition,
	loadDefinitionRegistry,
} from "./registry";
export { backendIssue, backendSupport } from "./registry/backend-support";
export type { RemovalBlockers } from "./registry/loader";
export {
	mobileAppFrameworkIds,
	mobileAppFrameworkInPlay,
	mobileAppFrameworks,
} from "./registry/mobiles";
export { matchQuery } from "./registry/search";
export type {
	LoadedAddonDefinition,
	LoadedDefinitionRegistry,
} from "./registry/types";
export {
	type ResolvedForgeConfig,
	resolveForgeConfig,
} from "./resolved-config";
export { type RpcDescriptor, rpcDescriptor, rpcDescriptors } from "./rpc";
export { default as shared } from "./shared";
export { default as nativewind } from "./style/nativewind";
export { default as tailwind } from "./style/tailwind";
export { templates } from "./template";
export {
	offeredAddons,
	optionalAddonIssue,
} from "./tooling/availability";
export { dockerApiFiles } from "./tooling/docker-api";
export { flyApiFiles } from "./tooling/fly-api";
export { adoptedCiFiles } from "./tooling/github-ci";
export { githubDeployFiles } from "./tooling/github-deploy";
export { default as gitignore } from "./tooling/gitignore";
export { localServicesFiles } from "./tooling/local-services";
export { railwayApiFiles } from "./tooling/railway-api";
export { forgeUpdateProducer } from "./tooling/templates";
export { default as typescript } from "./tooling/typescript";
export { vscodeFiles } from "./tooling/vscode";
export { default as ui } from "./ui";
export { hasUiPackage, recordsUnstyledUi } from "./ui/web";
export { catalogRef, type VersionKey, wranglerMinimumNode } from "./versions";
export {
	addWebAppConfig,
	primaryWebAppName,
	removeWebAppConfig,
	reservedWebAppNames,
	type WebAppConfig,
	type WebAppInstance,
	type WebAppPlacement,
	webAppInstances,
	webAppNameRuleIssue,
	webAppNameSchema,
	webAppNamesIssue,
	webAppPlacements,
	webAppPortIssue,
	webAppsIssueMessage,
	webAppsSchema,
	withWebAppPorts,
} from "./web-apps";
export { default as bun } from "./workspace/bun";
export { probeWorkspaceCommandVersions } from "./workspace/command-versions";
export { default as pnpm } from "./workspace/pnpm";
export {
	emptyVariables,
	type FirstCommand,
	type FirstCommandKind,
	firstCommands,
} from "./workspace/readme";
export { default as root } from "./workspace/root";
export { default as yarn } from "./workspace/yarn";
