export { default as trpc } from "./api/trpc";
export {
	type ApiHost,
	type ApiHostConsumer,
	apiHostError,
	apiHostFramework,
	apiHostFrameworks,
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
	Backend,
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
	backends,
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
export { default as express, expressFramework } from "./frameworks/express";
export {
	default as fastify,
	fastifyFramework,
} from "./frameworks/fastify";
export { default as hono, honoFramework } from "./frameworks/hono";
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
export {
	secondaryClientOrigins,
	standaloneBackendDevPort,
	webDevPort,
} from "./origins";
export { default as drizzle } from "./orm/drizzle";
export { default as prisma } from "./orm/prisma";
export { pmRunIn } from "./pm";
export {
	builtins,
	decodeRegistryPackageManifest,
	findRemovalBlockers,
	importRegistryPackage,
	loadAddonDefinition,
	loadDefinitionRegistry,
	RegistryLoadError,
	RegistryPackageManifestSchema,
} from "./registry";
export {
	standaloneBackendFrameworks,
	standaloneBackendIds,
	standaloneBackendInPlay,
} from "./registry/backends";
export type {
	LoadDefinitionRegistryOptions,
	RegistryPackageImport,
	RegistryPackageImporter,
	RemovalBlockers,
} from "./registry/loader";
export {
	mobileAppFrameworkIds,
	mobileAppFrameworkInPlay,
	mobileAppFrameworks,
} from "./registry/mobiles";
export { matchQuery } from "./registry/search";
export type {
	LoadedAddonDefinition,
	LoadedDefinitionRegistry,
	RegistryDescriptor,
	RegistryPackageManifest,
	RegistryUnit,
} from "./registry/types";
export { type RpcDescriptor, rpcDescriptor, rpcDescriptors } from "./rpc";
export { default as shared } from "./shared";
export { default as nativewind } from "./style/nativewind";
export { default as tailwind } from "./style/tailwind";
export { default as gitignore } from "./tooling/gitignore";
export { default as typescript } from "./tooling/typescript";
export { default as ui } from "./ui";
export {
	addWebAppConfig,
	primaryWebAppName,
	removeWebAppConfig,
	reservedWebAppNames,
	type WebAppConfig,
	type WebAppInstance,
	webAppInstances,
	webAppNamesIssue,
	webAppPortIssue,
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
