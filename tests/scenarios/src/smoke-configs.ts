import { plainHono } from "./docker-configs";
import type { createProject } from "./utils/harness";

export type SmokeConfig = Parameters<typeof createProject>[1];

export interface NamedSmokeConfig {
	readonly name: string;
	readonly config: SmokeConfig;
}

export const wranglerSchemaDigest =
	"7cc3b87755269d12364d29ad108dd30c9d71168dd90c10c874638c8c4be76310";

export const cloudflareApiConfig = {
	...plainHono,
	addons: ["cloudflare-api"],
};

export const minimalConfig = {
	name: "tiny",
	slug: "tiny",
	web: "nextjs",
};

export const namedPrimaryConfig = {
	web: "tanstack-router",
	webName: "vault",
	webApps: [{ name: "site", framework: "nextjs" }],
	backend: "hono",
	rpc: "orpc",
	style: "tailwind",
	linter: "biome",
	packageManager: "pnpm",
};

export const secondaryAppCases = [
	{ primary: "tanstack-router", secondary: "nextjs", backend: "hono" },
	{ primary: "nextjs", secondary: "tanstack-router", backend: "hono" },
	{ primary: "react-router", secondary: "tanstack-start" },
	{ primary: "tanstack-start", secondary: "react-router" },
];

export function secondaryAppConfig({
	primary,
	secondary,
	backend,
}: (typeof secondaryAppCases)[number]): SmokeConfig {
	return {
		web: primary,
		backend,
		rpc: "trpc",
		authentication: "better-auth",
		authMethods: primary === "tanstack-start" ? ["email-password"] : undefined,
		orm: "drizzle",
		database: "sqlite",
		style: "tailwind",
		linter: "biome",
		packageManager: "pnpm",
		webApps: [{ name: "admin", framework: secondary }],
	};
}

export const honoSecondaryWebAppConfig = {
	web: "tanstack-router",
	backend: "hono",
	rpc: "trpc",
	authentication: "better-auth",
	orm: "drizzle",
	database: "sqlite",
	style: "tailwind",
	linter: "biome",
	packageManager: "pnpm",
	webApps: [{ name: "admin", framework: "tanstack-router" }],
};

export const tanstackStartConfig = {
	authentication: "better-auth",
	database: "postgresql",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "tanstack-start",
};

export const tanstackRouterWorkerConfig = {
	addons: ["worker"],
	linter: "biome",
	packageManager: "pnpm",
	style: "tailwind",
	web: "tanstack-router",
};

export const reactRouterConfig = {
	authentication: "better-auth",
	database: "postgresql",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "react-router",
};

type MultiPmCase = readonly [
	article: "a" | "an",
	pm: "bun" | "yarn" | "npm" | "pnpm",
	packageManager: "Bun" | "Yarn" | "npm" | "pnpm",
];

export const multiPmCases: ReadonlyArray<MultiPmCase> = [
	["a", "bun", "Bun"],
	["a", "yarn", "Yarn"],
	["an", "npm", "npm"],
	["a", "pnpm", "pnpm"],
];

export function multiPmConfig(packageManager: MultiPmCase[2]): SmokeConfig {
	return {
		authentication: "better-auth",
		database: "postgresql",
		linter: "biome",
		orm: "drizzle",
		packageManager,
		rpc: "trpc",
		style: "tailwind",
		web: "nextjs",
	};
}

export const linkedExpoSettings = {
	owner: "acme",
	ios: { bundleIdentifier: "com.acme.app" },
	android: { package: "com.acme.app" },
	extra: { eas: { projectId: "ffe12201-815e-4b26-8539-e6275409606c" } },
};

export const expoRpcs = ["trpc", "orpc"] satisfies ReadonlyArray<
	"trpc" | "orpc"
>;

export function expoConfig(rpc: (typeof expoRpcs)[number]): SmokeConfig {
	return {
		addons: ["expo-eas"],
		authentication: "better-auth",
		authPlugins: ["polar"],
		backend: "hono",
		database: "sqlite",
		linter: "biome",
		mobile: "expo",
		nativeStyleFramework: "nativewind",
		orm: "drizzle",
		packageManager: "pnpm",
		platforms: ["web", "mobile"],
		rpc,
		style: "tailwind",
		web: "nextjs",
	};
}

const defaultPresetConfig = {
	addons: ["commitlint", "github-ci", "lefthook", "vscode"],
	authentication: "better-auth",
	backend: "self",
	catalogs: "scoped",
	database: "postgresql",
	databaseProvider: "neon",
	orm: "drizzle",
	rpc: "trpc",
	style: "tailwind",
	uiLibrary: "base-ui",
	web: "nextjs",
};

export const linterSwitchCases = [
	{
		from: "biome",
		to: "oxc",
		surfaces: {
			configFiles: [".oxlintrc.json", ".oxfmtrc.json"],
			devDependencies: ["oxlint", "oxfmt"],
			absentConfigFiles: ["biome.json"],
			absentDevDependencies: ["@biomejs/biome"],
		},
	},
	{
		from: "oxc",
		to: "biome",
		surfaces: {
			configFiles: ["biome.json"],
			devDependencies: ["@biomejs/biome"],
			absentConfigFiles: [".oxlintrc.json", ".oxfmtrc.json"],
			absentDevDependencies: ["oxlint", "oxfmt"],
		},
	},
];

export function linterSwitchConfig(from: string): SmokeConfig {
	return { ...defaultPresetConfig, linter: from, packageManager: "pnpm" };
}

export const oxcCheckCases = [
	{ name: "default", config: defaultPresetConfig },
	{
		name: "full-stack",
		config: {
			addons: ["commitlint", "github-ci", "lefthook", "vscode"],
			authentication: "better-auth",
			authMethods: ["email-password", "passkey", "email-otp"],
			backend: "hono",
			catalogs: "scoped",
			database: "sqlite",
			emailProvider: "resend",
			orm: "drizzle",
			rpc: "orpc",
			style: "tailwind",
			uiLibrary: "base-ui",
			web: "tanstack-router",
			webApps: [{ name: "admin", framework: "nextjs" }],
		},
	},
	{
		name: "self-host-client",
		config: {
			addons: ["commitlint", "github-ci", "lefthook", "vscode"],
			authentication: "better-auth",
			backend: "self",
			database: "sqlite",
			orm: "drizzle",
			rpc: "orpc",
			web: "tanstack-start",
			webApps: [{ name: "admin", framework: "nextjs", client: true }],
		},
	},
];

export function oxcCheckConfig(config: SmokeConfig): SmokeConfig {
	return { ...config, linter: "oxc", packageManager: "pnpm" };
}

const productionConfig = {
	authentication: "better-auth",
	authMethods: ["email-password"],
	database: "sqlite",
	linter: "biome",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
};

export const productionHonoConfig = {
	...productionConfig,
	web: "tanstack-router",
	backend: "hono",
	addons: ["lefthook", "production-check"],
	orm: "drizzle",
};

export const productionWebAppsConfig = {
	...productionConfig,
	web: "tanstack-start",
	backend: "self",
	webApps: [{ name: "admin", framework: "react-router" }],
	orm: "drizzle",
};

export const productionNextWorkerConfig = {
	...productionConfig,
	web: "nextjs",
	backend: "self",
	orm: "prisma",
	addons: ["worker", "production-check"],
};

const authPluginConfig = {
	authMethods: ["email-password", "google", "passkey"],
	authPlugins: ["two-factor", "username", "admin", "organization"],
};

export const prismaConfig = {
	...authPluginConfig,
	authentication: "better-auth",
	database: "postgresql",
	linter: "biome",
	orm: "prisma",
	packageManager: "pnpm",
	style: "tailwind",
	web: "nextjs",
};

export const drizzleConfig = {
	...authPluginConfig,
	authentication: "better-auth",
	database: "postgresql",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "nextjs",
};

export const drizzleMysqlConfig = {
	...authPluginConfig,
	authentication: "better-auth",
	database: "mysql",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "nextjs",
};

export const drizzlePlanetscaleMysqlConfig = {
	...authPluginConfig,
	authentication: "better-auth",
	database: "mysql",
	databaseProvider: "planetscale",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	style: "tailwind",
	web: "nextjs",
};

export const prismaMysqlConfig = {
	...authPluginConfig,
	authentication: "better-auth",
	database: "mysql",
	linter: "biome",
	orm: "prisma",
	packageManager: "pnpm",
	style: "tailwind",
	web: "nextjs",
};

export const prismaSqliteConfig = {
	...authPluginConfig,
	authentication: "better-auth",
	database: "sqlite",
	linter: "biome",
	orm: "prisma",
	packageManager: "pnpm",
	style: "tailwind",
	web: "nextjs",
};

export const drizzleSqliteConfig = {
	...authPluginConfig,
	authentication: "better-auth",
	database: "sqlite",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "nextjs",
};

export const prismaPlanetscalePasskeyConfig = {
	...authPluginConfig,
	authentication: "better-auth",
	database: "mysql",
	databaseProvider: "planetscale",
	linter: "biome",
	orm: "prisma",
	packageManager: "pnpm",
	web: "nextjs",
};

export const postgresProviderCells = [
	{ provider: "planetscale", transaction: "supported", client: "pg" },
	{ provider: "neon", transaction: "unsupported", client: "pg" },
	{ provider: "nile", transaction: "supported", client: "pg" },
	{ provider: "supabase", transaction: "supported", client: "postgres" },
	{ provider: "prisma-postgres", transaction: "supported", client: "pg" },
] as const satisfies ReadonlyArray<{
	readonly provider: string;
	readonly transaction: "supported" | "unsupported";
	readonly client: "pg" | "postgres";
}>;

export function postgresProviderConfig(
	provider: (typeof postgresProviderCells)[number]["provider"],
): SmokeConfig {
	return {
		authentication: "better-auth",
		database: "postgresql",
		databaseProvider: provider,
		linter: "biome",
		orm: "drizzle",
		packageManager: "pnpm",
		rpc: "trpc",
		style: "tailwind",
		web: "nextjs",
	};
}

export const emailBaselineConfig = {
	name: "acme",
	slug: "acme",
	platforms: ["web"],
	web: "tanstack-router",
	backend: "hono",
	rpc: "orpc",
	orm: "drizzle",
	database: "postgresql",
	authentication: "better-auth",
	authMethods: ["passkey", "email-otp", "magic-link"],
	authPlugins: ["organization"],
	emailProvider: "resend",
	addons: ["vitest"],
	packageManager: "pnpm",
};

export const emailAuthCases = [
	{ backend: "hono", web: "nextjs", emailProvider: "resend" },
	{ backend: "fastify", web: "tanstack-router", emailProvider: "postmark" },
	{ backend: "express", web: "tanstack-router", emailProvider: "smtp" },
];

export function emailAuthConfig({
	backend,
	web,
	emailProvider,
}: (typeof emailAuthCases)[number]): SmokeConfig {
	return {
		addons: ["vitest"],
		authentication: "better-auth",
		authMethods: ["email-password", "email-otp", "magic-link"],
		backend,
		database: "sqlite",
		emailProvider,
		linter: "biome",
		orm: "drizzle",
		packageManager: "pnpm",
		rpc: "trpc",
		style: "tailwind",
		web,
	};
}

export const invitationsConfig = {
	authentication: "better-auth",
	authMethods: ["email-password"],
	authPlugins: ["two-factor", "organization"],
	backend: "self",
	database: "sqlite",
	linter: "biome",
	name: "Acme Works",
	orm: "drizzle",
	packageManager: "pnpm",
	style: "tailwind",
	web: "nextjs",
};

export const tarballConfig = { packageManager: "pnpm" };

export const honoServerUrlConfig = {
	backend: "hono",
	linter: "biome",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "tanstack-router",
	webApps: [{ name: "admin", framework: "nextjs", client: true }],
};

export const prismaSqliteServerCases = [
	{ backend: "hono", databaseProvider: undefined },
	{ backend: "express", databaseProvider: "turso" },
] as const;

export function prismaSqliteServerConfig({
	backend,
	databaseProvider,
}: (typeof prismaSqliteServerCases)[number]): SmokeConfig {
	return {
		authentication: "better-auth",
		backend,
		database: "sqlite",
		databaseProvider,
		linter: "biome",
		orm: "prisma",
		packageManager: "pnpm",
		rpc: "trpc",
		style: "tailwind",
		web: "tanstack-router",
	};
}

export const originsBackends = ["hono", "express", "fastify", "elysia"];

export function originsConfig(backend: string): SmokeConfig {
	return {
		backend,
		linter: "biome",
		packageManager: "pnpm",
		rpc: "trpc",
		style: "tailwind",
		web: "tanstack-router",
	};
}

export const honoNextjsConfig = {
	authentication: "better-auth",
	authMethods: ["email-password", "email-otp", "google", "apple", "passkey"],
	authPlugins: ["username", "admin", "polar"],
	backend: "hono",
	database: "sqlite",
	emailProvider: "smtp",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "nextjs",
};

export const honoSpaConfig = {
	authentication: "better-auth",
	backend: "hono",
	database: "postgresql",
	emailProvider: "resend",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "tanstack-router",
};

export const elysiaRpcs = ["none", "trpc", "orpc"] as const;

export function elysiaConfig(rpc: (typeof elysiaRpcs)[number]): SmokeConfig {
	return {
		authentication: "better-auth",
		authMethods: ["email-password"],
		backend: "elysia",
		database: "sqlite",
		orm: "drizzle",
		packageManager: "pnpm",
		...(rpc === "none" ? {} : { rpc }),
		web: "tanstack-router",
		webApps: [{ name: "admin", framework: "nextjs", client: true }],
	};
}

export const fastifyNextjsConfig = {
	authentication: "better-auth",
	authPlugins: ["polar"],
	backend: "fastify",
	database: "sqlite",
	emailProvider: "postmark",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "nextjs",
};

export const fastifySpaConfig = {
	authentication: "better-auth",
	backend: "fastify",
	database: "sqlite",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "tanstack-router",
};

export const expressNextjsConfig = {
	authentication: "better-auth",
	authPlugins: ["polar"],
	backend: "express",
	database: "sqlite",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "nextjs",
};

export const expressSpaConfig = {
	authentication: "better-auth",
	backend: "express",
	database: "sqlite",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "tanstack-router",
};

export const scopeOrderConfig = {
	authentication: "better-auth",
	authMethods: ["passkey", "email-otp"],
	authPlugins: ["polar"],
	backend: "hono",
	database: "sqlite",
	emailProvider: "resend",
	linter: "biome",
	name: "meisai",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	slug: "meisai",
	style: "tailwind",
	web: "nextjs",
	webApps: [{ name: "site", framework: "nextjs" }],
};

export const secondaryClientRpcs = ["trpc", "orpc"] as const;

export function secondaryClientConfig(
	rpc: (typeof secondaryClientRpcs)[number],
): SmokeConfig {
	return {
		authentication: "better-auth",
		authMethods: ["email-password", "passkey"],
		backend: "hono",
		database: "sqlite",
		orm: "drizzle",
		packageManager: "pnpm",
		rpc,
		web: "tanstack-router",
		webApps: [{ name: "admin", framework: "nextjs", client: true }],
		style: "tailwind",
	};
}

export const webAppsStartedConfig = {
	authentication: "better-auth",
	authMethods: ["email-password"],
	backend: "hono",
	database: "sqlite",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	linter: "biome",
	web: "tanstack-router",
	webApps: [{ name: "admin", framework: "nextjs" }],
};

export const addedClientConfig = {
	authentication: "better-auth",
	authMethods: ["email-password"],
	backend: "hono",
	database: "sqlite",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	style: "tailwind",
	web: "tanstack-router",
	webApps: [{ name: "admin", framework: "tanstack-router", client: true }],
};

export const workosConfig = {
	authentication: "workos",
	backend: "self",
	addons: ["production-check"],
	packageManager: "pnpm",
	style: "tailwind",
	linter: "biome",
	web: "nextjs",
};

export const defaultSelfNextjsConfig = {
	authentication: "better-auth",
	backend: "self",
	database: "sqlite",
	orm: "drizzle",
	packageManager: "pnpm",
	style: "tailwind",
	web: "nextjs",
};

export const secondaryClientSelfConfig = {
	authentication: "better-auth",
	authMethods: ["email-password", "passkey"],
	backend: "self",
	database: "sqlite",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "trpc",
	web: "nextjs",
	webApps: [{ name: "admin", framework: "nextjs", client: true }],
	style: "tailwind",
};

export const orpcHonoHostWebs = ["tanstack-router", "react-router"];

export function orpcHonoHostConfig(web: string): SmokeConfig {
	return {
		authentication: "better-auth",
		backend: "hono",
		database: "sqlite",
		linter: "biome",
		orm: "drizzle",
		packageManager: "pnpm",
		rpc: "orpc",
		style: "tailwind",
		web,
	};
}

export const honoReactRouterRpcs = ["trpc", undefined] as const;

export function honoReactRouterConfig(
	rpc: (typeof honoReactRouterRpcs)[number],
): SmokeConfig {
	return {
		authentication: "better-auth",
		backend: "hono",
		database: "sqlite",
		linter: "biome",
		orm: "drizzle",
		packageManager: "pnpm",
		rpc,
		style: "tailwind",
		web: "react-router",
	};
}

export const orpcStandaloneCases = [
	{ backend: "express", contextProbe: false },
	{ backend: "fastify", contextProbe: true },
];

export function orpcStandaloneConfig(backend: string): SmokeConfig {
	return {
		authentication: "better-auth",
		backend,
		database: "sqlite",
		linter: "biome",
		orm: "drizzle",
		packageManager: "pnpm",
		rpc: "orpc",
		style: "tailwind",
		web: "tanstack-router",
	};
}

export const orpcHonoClientWebs = ["nextjs", "tanstack-start"];

export function orpcHonoClientConfig(web: string): SmokeConfig {
	return {
		authentication: "better-auth",
		backend: "hono",
		database: "sqlite",
		orm: "drizzle",
		packageManager: "pnpm",
		rpc: "orpc",
		style: "tailwind",
		web,
	};
}

export const orpcSelfNextjsConfig = {
	authentication: "better-auth",
	authMethods: ["email-password", "email-otp"],
	backend: "self",
	database: "sqlite",
	emailProvider: "smtp",
	linter: "biome",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "orpc",
	style: "tailwind",
	web: "nextjs",
};

export const selfHostCases = [
	{ web: "tanstack-start", rpc: "orpc", orm: "drizzle", secondary: false },
	{ web: "react-router", rpc: "orpc", orm: "drizzle", secondary: false },
	{ web: "tanstack-start", rpc: "orpc", orm: "drizzle", secondary: true },
	{ web: "react-router", rpc: "orpc", orm: "drizzle", secondary: true },
	{
		web: "tanstack-start",
		rpc: "trpc",
		orm: "drizzle",
		secondary: false,
		injectPort: true,
	},
	{
		web: "react-router",
		rpc: "trpc",
		orm: "drizzle",
		secondary: false,
		injectPort: true,
	},
	{ web: "react-router", rpc: "orpc", orm: "prisma", secondary: false },
] as const;

type SelfHostCase = (typeof selfHostCases)[number];

export function selfHostOtpTiming({ web, rpc, secondary }: SelfHostCase) {
	return web === "tanstack-start" && rpc === "orpc" && !secondary;
}

export function selfHostConfig(cell: SelfHostCase): SmokeConfig {
	const { web, rpc, orm, secondary } = cell;
	const otpTiming = selfHostOtpTiming(cell);
	return {
		authentication: "better-auth",
		authMethods: otpTiming
			? ["email-password", "email-otp"]
			: ["email-password"],
		backend: "self",
		database: "sqlite",
		...(otpTiming ? { emailProvider: "smtp" } : {}),
		linter: "biome",
		orm,
		packageManager: "pnpm",
		rpc,
		style: "tailwind",
		web,
		...(secondary
			? {
					webApps: [{ name: "admin", framework: "nextjs", client: true }],
				}
			: {}),
	};
}

export const smokeConfigs: ReadonlyArray<NamedSmokeConfig> = [
	{ name: "web minimal", config: minimalConfig },
	{ name: "web named primary", config: namedPrimaryConfig },
	...secondaryAppCases.map((row) => ({
		name: `web ${row.primary} with a ${row.secondary} secondary`,
		config: secondaryAppConfig(row),
	})),
	{ name: "web hono secondary web app", config: honoSecondaryWebAppConfig },
	{ name: "web tanstack start", config: tanstackStartConfig },
	{ name: "web tanstack router worker", config: tanstackRouterWorkerConfig },
	{ name: "web react router", config: reactRouterConfig },
	...multiPmCases.map(([, pm, packageManager]) => ({
		name: `multi pm ${pm}`,
		config: multiPmConfig(packageManager),
	})),
	...expoRpcs.map((rpc) => ({
		name: `mobile expo ${rpc}`,
		config: expoConfig(rpc),
	})),
	...linterSwitchCases.map(({ from, to }) => ({
		name: `tooling switch ${from} to ${to}`,
		config: linterSwitchConfig(from),
	})),
	...oxcCheckCases.map(({ name, config }) => ({
		name: `tooling oxc ${name}`,
		config: oxcCheckConfig(config),
	})),
	{ name: "production cloudflare api", config: cloudflareApiConfig },
	{ name: "production hono", config: productionHonoConfig },
	{ name: "production web apps", config: productionWebAppsConfig },
	{ name: "production next worker", config: productionNextWorkerConfig },
	{ name: "database prisma", config: prismaConfig },
	{ name: "database drizzle", config: drizzleConfig },
	{ name: "database drizzle mysql", config: drizzleMysqlConfig },
	{
		name: "database drizzle planetscale mysql",
		config: drizzlePlanetscaleMysqlConfig,
	},
	{ name: "database prisma mysql", config: prismaMysqlConfig },
	{ name: "database prisma sqlite", config: prismaSqliteConfig },
	{ name: "database drizzle sqlite", config: drizzleSqliteConfig },
	{
		name: "database prisma planetscale passkey",
		config: prismaPlanetscalePasskeyConfig,
	},
	...postgresProviderCells.map(({ provider }) => ({
		name: `database drizzle ${provider}`,
		config: postgresProviderConfig(provider),
	})),
	{ name: "email baseline", config: emailBaselineConfig },
	...emailAuthCases.map((row) => ({
		name: `email auth ${row.backend}`,
		config: emailAuthConfig(row),
	})),
	{ name: "email invitations", config: invitationsConfig },
	{ name: "tarball", config: tarballConfig },
	{ name: "api hono server url", config: honoServerUrlConfig },
	...prismaSqliteServerCases.map((row) => ({
		name: `api prisma sqlite ${row.backend}`,
		config: prismaSqliteServerConfig(row),
	})),
	...originsBackends.map((backend) => ({
		name: `api origins ${backend}`,
		config: originsConfig(backend),
	})),
	{ name: "api hono nextjs", config: honoNextjsConfig },
	{ name: "api hono spa", config: honoSpaConfig },
	...elysiaRpcs.map((rpc) => ({
		name: `api elysia ${rpc}`,
		config: elysiaConfig(rpc),
	})),
	{ name: "api fastify nextjs", config: fastifyNextjsConfig },
	{ name: "api fastify spa", config: fastifySpaConfig },
	{ name: "api express nextjs", config: expressNextjsConfig },
	{ name: "api express spa", config: expressSpaConfig },
	{ name: "auth scope order", config: scopeOrderConfig },
	...secondaryClientRpcs.map((rpc) => ({
		name: `auth secondary client ${rpc}`,
		config: secondaryClientConfig(rpc),
	})),
	{ name: "auth web apps started", config: webAppsStartedConfig },
	{ name: "auth added client", config: addedClientConfig },
	{ name: "auth workos", config: workosConfig },
	{ name: "auth default self nextjs", config: defaultSelfNextjsConfig },
	{ name: "auth secondary client self", config: secondaryClientSelfConfig },
	...orpcHonoHostWebs.map((web) => ({
		name: `rpc orpc hono host ${web}`,
		config: orpcHonoHostConfig(web),
	})),
	...honoReactRouterRpcs.map((rpc) => ({
		name: `rpc hono react router ${rpc ?? "auth"}`,
		config: honoReactRouterConfig(rpc),
	})),
	...orpcStandaloneCases.map(({ backend }) => ({
		name: `rpc orpc ${backend} spa`,
		config: orpcStandaloneConfig(backend),
	})),
	...orpcHonoClientWebs.map((web) => ({
		name: `rpc orpc hono client ${web}`,
		config: orpcHonoClientConfig(web),
	})),
	{ name: "self host orpc nextjs", config: orpcSelfNextjsConfig },
	...selfHostCases.map((cell) => ({
		name: `self host ${cell.rpc} ${cell.web} ${cell.orm}${cell.secondary ? " secondary" : ""}`,
		config: selfHostConfig(cell),
	})),
];

const vercelNext = {
	web: "nextjs",
	backend: "self",
	packageManager: "pnpm",
	addons: ["vercel-web"],
};

export const vercelApps = [
	{ name: "web", config: vercelNext },
	{
		name: "store",
		config: {
			...vercelNext,
			webName: "store",
			authentication: "better-auth",
			authMethods: ["email-password"],
			orm: "drizzle",
			database: "postgresql",
			addons: ["vercel-web", "production-check"],
		},
	},
];
