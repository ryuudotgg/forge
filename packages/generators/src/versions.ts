import { runtimes } from "@ryuugg/core";
import expoNativeModules from "expo/bundledNativeModules.json";
import expoPackage from "expo/package.json";
import { authUsesPasskey } from "./auth/methods";
import type { ForgeConfig } from "./config";

export const deploymentBinaries = {
	flyctl: {
		url: "https://github.com/superfly/flyctl/releases/download/v0.5.38/flyctl_0.5.38_Linux_x86_64.tar.gz",
		sha256: "14803c114f6fa127b84040e674bb59c59a0b02a6c4b028de522a6a7530ed3940",
	},
	railway: {
		url: "https://github.com/railwayapp/cli/releases/download/v5.90.8/railway-v5.90.8-x86_64-unknown-linux-gnu.tar.gz",
		sha256: "5130996a1ca6220306a2f0bfad390655314a520e245b38911b28d1c5c405f552",
	},
};

export const wranglerMinimumNode = "22.19.0";

export const nodeBookwormSlimDigests: ReadonlyMap<string, string> = new Map([
	[
		"22.24.0",
		"bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070",
	],
	[
		"24.24.0",
		"115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8",
	],
	[
		"26.15.0",
		"4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f",
	],
]);

export const catalogGroups = [
	"Framework",
	"UI",
	"Styling",
	"Validation & Env",
	"Database",
	"Utilities",
	"Tooling",
	"Types",
] as const;

export type CatalogGroup = (typeof catalogGroups)[number];

export interface CatalogEntry {
	readonly name: string;
	readonly version: string;
	readonly group: CatalogGroup;
	readonly hostDependency?: true;
	readonly builds?: ReadonlyArray<string>;
}

export const catalogNames = {
	Framework: "framework",
	UI: "ui",
	Styling: "styling",
	"Validation & Env": "validation",
	Database: "database",
	Utilities: "utilities",
	Tooling: "tooling",
	Types: "types",
} as const satisfies Record<CatalogGroup, string>;

export const versions = {
	yaml: { name: "yaml", version: "2.9.1", group: "Tooling" },
	biome: {
		name: "@biomejs/biome",
		version: "2.6.11",
		group: "Tooling",
	},
	oxlint: {
		name: "oxlint",
		version: "1.98.0",
		group: "Tooling",
	},
	oxfmt: { name: "oxfmt", version: "0.83.0", group: "Tooling" },
	commitlintCli: {
		name: "@commitlint/cli",
		version: "^21.0.2",
		group: "Tooling",
	},
	commitlintConfigConventional: {
		name: "@commitlint/config-conventional",
		version: "^21.0.2",
		group: "Tooling",
	},
	commitlintTypes: {
		name: "@commitlint/types",
		version: "^21.0.1",
		group: "Tooling",
	},
	lefthook: {
		name: "lefthook",
		version: "^2.1.9",
		group: "Tooling",
		builds: ["lefthook"],
	},
	sherif: { name: "sherif", version: "^1.11.1", group: "Tooling" },
	turbo: { name: "turbo", version: "^2.9.18", group: "Tooling" },
	typescript: { name: "typescript", version: "7.0.2", group: "Tooling" },
	vitest: {
		name: "vitest",
		version: "^5.0.0",
		group: "Tooling",
		builds: ["esbuild"],
	},
	vercelCli: { name: "vercel", version: "69.10.0", group: "Tooling" },
	easCli: { name: "eas-cli", version: "28.5.0", group: "Tooling" },
	wrangler: {
		name: "wrangler",
		version: "4.177.0",
		group: "Tooling",
		builds: ["esbuild", "workerd"],
	},
	tsdown: { name: "tsdown", version: "^0.23.0", group: "Tooling" },
	tsx: {
		name: "tsx",
		version: "^4.23.12",
		group: "Tooling",
		builds: ["esbuild"],
	},

	betterAuthExpo: {
		name: "@better-auth/expo",
		version: "^1.7.0",
		group: "Framework",
	},
	expo: { name: "expo", version: expoPackage.version, group: "Framework" },
	expoConstants: {
		name: "expo-constants",
		version: expoNativeModules["expo-constants"],
		group: "Framework",
	},
	expoLinking: {
		name: "expo-linking",
		version: expoNativeModules["expo-linking"],
		group: "Framework",
	},
	expoRouter: {
		name: "expo-router",
		version: expoNativeModules["expo-router"],
		group: "Framework",
	},
	expoSecureStore: {
		name: "expo-secure-store",
		version: expoNativeModules["expo-secure-store"],
		group: "Framework",
	},
	isbot: { name: "isbot", version: "5.2.6", group: "Framework" },
	serverOnly: { name: "server-only", version: "^0.0.1", group: "Framework" },
	hono: { name: "hono", version: "5.0.3", group: "Framework" },
	honoNodeServer: {
		name: "@hono/node-server",
		version: "2.1.13",
		group: "Framework",
	},
	honoTrpcServer: {
		name: "@hono/trpc-server",
		version: "0.4.2",
		group: "Framework",
	},
	typebox: {
		name: "@sinclair/typebox",
		version: "0.34.52",
		group: "Framework",
	},
	elysia: { name: "elysia", version: "1.4.34", group: "Framework" },
	elysiaNode: { name: "@elysiajs/node", version: "1.4.5", group: "Framework" },
	fastify: { name: "fastify", version: "5.12.10", group: "Framework" },
	fastifyCors: {
		name: "@fastify/cors",
		version: "11.4.3",
		group: "Framework",
	},
	express: { name: "express", version: "5.3.0", group: "Framework" },
	expressCors: { name: "cors", version: "2.8.6", group: "Framework" },

	next: { name: "next", version: "16.5.3", group: "Framework" },

	react: { name: "react", version: "^19.3.1", group: "Framework" },
	reactDom: { name: "react-dom", version: "^19.3.1", group: "Framework" },
	reactNative: {
		name: "react-native",
		version: expoNativeModules["react-native"],
		group: "Framework",
	},
	reactNativeMetroConfig: {
		name: "@react-native/metro-config",
		version: expoNativeModules["react-native"],
		group: "Tooling",
	},
	reactNativeSafeAreaContext: {
		name: "react-native-safe-area-context",
		version: expoNativeModules["react-native-safe-area-context"],
		group: "Framework",
	},
	reactNativeScreens: {
		name: "react-native-screens",
		version: expoNativeModules["react-native-screens"],
		group: "Framework",
	},

	reactRouter: {
		name: "react-router",
		version: "8.5.5",
		group: "Framework",
	},
	reactRouterDev: {
		name: "@react-router/dev",
		version: "8.5.5",
		group: "Tooling",
	},
	reactRouterNode: {
		name: "@react-router/node",
		version: "8.5.5",
		group: "Framework",
	},
	srvx: { name: "srvx", version: "1.0.10", group: "Framework" },

	tanstackReactRouter: {
		name: "@tanstack/react-router",
		version: "1.171.0",
		group: "Framework",
	},
	tanstackReactStart: {
		name: "@tanstack/react-start",
		version: "1.170.1",
		group: "Framework",
	},
	tanstackRouterCli: {
		name: "@tanstack/router-cli",
		version: "1.168.2",
		group: "Tooling",
	},
	tanstackRouterPlugin: {
		name: "@tanstack/router-plugin",
		version: "1.170.1",
		group: "Tooling",
	},

	vite: {
		name: "vite",
		version: "8.4.4",
		group: "Tooling",
		builds: ["esbuild"],
	},
	viteReact: {
		name: "@vitejs/plugin-react",
		version: "6.3.1",
		group: "Tooling",
	},

	nativewind: {
		name: "nativewind",
		version: "5.0.0-rc.2",
		group: "Styling",
	},
	reactNativeCss: {
		name: "react-native-css",
		version: "4.0.0-rc.1",
		group: "Styling",
	},
	reactNativeReanimated: {
		name: "react-native-reanimated",
		version: expoNativeModules["react-native-reanimated"],
		group: "Framework",
	},
	reactNativeWorklets: {
		name: "react-native-worklets",
		version: expoNativeModules["react-native-worklets"],
		group: "Framework",
	},
	tailwindcss: { name: "tailwindcss", version: "^4.2.2", group: "Styling" },
	tailwindVite: {
		name: "@tailwindcss/vite",
		version: "^4.1.18",
		group: "Styling",
	},
	tailwindPostcss: {
		name: "@tailwindcss/postcss",
		version: "^4.2.2",
		group: "Styling",
	},
	twAnimateCss: {
		name: "tw-animate-css",
		version: "^1.4.0",
		group: "UI",
	},

	orpcClient: {
		name: "@orpc/client",
		version: "1.17.4",
		group: "Framework",
	},
	orpcServer: {
		name: "@orpc/server",
		version: "1.17.4",
		group: "Framework",
	},
	orpcTanstackQuery: {
		name: "@orpc/tanstack-query",
		version: "1.17.4",
		group: "Framework",
	},
	trpcServer: { name: "@trpc/server", version: "^11.28.6", group: "Framework" },
	trpcClient: { name: "@trpc/client", version: "^11.28.6", group: "Framework" },
	// npm skips deprecated versions while an undeprecated one matches, and every release from 11.28.6 is deprecated.
	trpcReactQuery: {
		name: "@trpc/react-query",
		version: "^11.28.6",
		group: "Framework",
	},
	tanstackReactQuery: {
		name: "@tanstack/react-query",
		version: "^5.90.5",
		group: "UI",
	},
	superjson: { name: "superjson", version: "^2.2.5", group: "Utilities" },

	redis: { name: "redis", version: "6.4.0", group: "Database" },
	drizzleOrm: {
		name: "drizzle-orm",
		version: "1.0.0-rc.5-ab785fc",
		group: "Database",
	},
	drizzleKit: {
		name: "drizzle-kit",
		version: "1.0.0-rc.5-ab785fc",
		group: "Database",
		builds: ["esbuild"],
	},
	drizzleZod: {
		name: "drizzle-zod",
		version: "^1.0.0-beta.12",
		group: "Database",
	},
	neonServerless: {
		name: "@neondatabase/serverless",
		version: "^1.0.2",
		group: "Database",
	},
	libsqlClient: {
		name: "@libsql/client",
		version: "^0.18.0",
		group: "Database",
		hostDependency: true,
	},
	planetscaleDatabase: {
		name: "@planetscale/database",
		version: "^2.0.0",
		group: "Database",
	},
	mysql2: {
		name: "mysql2",
		version: "^3.22.5",
		group: "Database",
	},
	prisma: {
		name: "prisma",
		version: "^7.8.0",
		group: "Database",
		builds: ["@prisma/engines", "prisma"],
	},
	prismaClient: {
		name: "@prisma/client",
		version: "^7.8.0",
		group: "Database",
	},
	prismaAdapterNeon: {
		name: "@prisma/adapter-neon",
		version: "^7.8.0",
		group: "Database",
	},
	prismaAdapterPg: {
		name: "@prisma/adapter-pg",
		version: "^7.8.0",
		group: "Database",
	},
	prismaAdapterLibsql: {
		name: "@prisma/adapter-libsql",
		version: "^7.8.0",
		group: "Database",
		hostDependency: true,
	},
	prismaAdapterMariadb: {
		name: "@prisma/adapter-mariadb",
		version: "^7.8.0",
		group: "Database",
	},
	prismaAdapterPlanetscale: {
		name: "@prisma/adapter-planetscale",
		version: "^7.8.0",
		group: "Database",
	},
	prismaAdapterBetterSqlite3: {
		name: "@prisma/adapter-better-sqlite3",
		version: "^7.8.0",
		group: "Database",
		hostDependency: true,
		builds: ["better-sqlite3"],
	},
	pg: {
		name: "pg",
		version: "^8.21.0",
		group: "Database",
	},
	postgres: {
		name: "postgres",
		version: "^4.0.0",
		group: "Database",
	},
	dotenvCli: {
		name: "dotenv-cli",
		version: "^11.0.0",
		group: "Utilities",
	},

	t3OssEnvCore: {
		name: "@t3-oss/env-core",
		version: "^0.13.11",
		group: "Validation & Env",
	},
	t3OssEnvNextjs: {
		name: "@t3-oss/env-nextjs",
		version: "^0.13.11",
		group: "Validation & Env",
	},
	zod: { name: "zod", version: "^4.3.6", group: "Validation & Env" },

	cn: { name: "cn", version: "^0.5.0", group: "Utilities" },
	nanoid: { name: "nanoid", version: "^6.0.0", group: "Utilities" },
	resend: { name: "resend", version: "^6.32.0", group: "Utilities" },
	postmark: { name: "postmark", version: "^5.1.0", group: "Utilities" },
	nodemailer: { name: "nodemailer", version: "^10.0.13", group: "Utilities" },
	reactEmail: {
		name: "react-email",
		version: "6.11.21",
		group: "Utilities",
		builds: ["esbuild"],
	},
	reactEmailUi: {
		name: "@react-email/ui",
		version: "6.11.21",
		group: "Utilities",
		builds: ["esbuild"],
	},
	classVarianceAuthority: {
		name: "class-variance-authority",
		version: "^0.7.1",
		group: "Utilities",
	},

	baseUiReact: { name: "@base-ui/react", version: "^1.5.0", group: "UI" },
	shadcn: { name: "shadcn", version: "^4.2.0", group: "UI" },
	nextThemes: { name: "next-themes", version: "^0.4.6", group: "Framework" },
	sonner: { name: "sonner", version: "^2.0.7", group: "UI" },
	inputOtp: { name: "input-otp", version: "^1.4.2", group: "UI" },

	workosAuthkit: {
		name: "@workos-inc/authkit-nextjs",
		version: "4.7.0",
		group: "Framework",
	},
	workosNode: {
		name: "@workos-inc/node",
		version: "12.6.0",
		group: "Framework",
	},
	betterAuth: {
		name: "better-auth",
		version: "^1.7.2",
		group: "Framework",
	},
	polarBetterAuth: {
		name: "@polar-sh/better-auth",
		version: "^3.0.2",
		group: "Framework",
	},
	betterAuthPasskey: {
		name: "@better-auth/passkey",
		version: "1.7.30",
		group: "Framework",
	},
	polarSdk: {
		name: "@polar-sh/sdk",
		version: "^1.6.0",
		group: "Framework",
	},

	typesBetterSqlite3: {
		name: "@types/better-sqlite3",
		version: "^9.0.0",
		group: "Types",
	},
	typesCors: { name: "@types/cors", version: "^2.8.19", group: "Types" },
	typesExpress: {
		name: "@types/express",
		version: "^5.0.6",
		group: "Types",
	},
	typesPg: { name: "@types/pg", version: "^8.20.0", group: "Types" },
	typesReact: { name: "@types/react", version: "^19.2.14", group: "Types" },
	typesReactDom: {
		name: "@types/react-dom",
		version: "^19.2.3",
		group: "Types",
	},
} as const satisfies Record<string, CatalogEntry>;

export type VersionKey = keyof typeof versions;

const passkeyBetterAuth = {
	name: "better-auth",
	version: "1.7.30",
	group: "Framework",
} as const satisfies CatalogEntry;

const expoReact = {
	...versions.react,
	version: expoNativeModules.react,
} as const satisfies CatalogEntry;

const expoReactDom = {
	...versions.reactDom,
	version: expoNativeModules["react-dom"],
} as const satisfies CatalogEntry;

const typesNode = { name: "@types/node", group: "Types" } as const;

export const lightningcssReactNativeCssCompiles = "1.30.1";
export const expoFingerprintMinimatch = "^11.0.13";
export const effectCoreLastPublished = "4.0.0-rc.113";

interface Variant {
	readonly applies: (config: ForgeConfig) => boolean;
	readonly entries: Partial<Record<VersionKey, CatalogEntry>>;
}

const variants: ReadonlyArray<Variant> = [
	{ applies: authUsesPasskey, entries: { betterAuth: passkeyBetterAuth } },
	{
		applies: (config) => config.mobile === "expo",
		entries: { react: expoReact, reactDom: expoReactDom },
	},
];

export function catalogRef(key: VersionKey, config: ForgeConfig = {}) {
	const entry: CatalogEntry =
		variants.find(
			(variant) => variant.applies(config) && key in variant.entries,
		)?.entries[key] ?? versions[key];

	return {
		name: entry.name,
		version: entry.version,
		catalog: catalogNames[entry.group],
	};
}

export function typesNodeRef(
	commandVersions: Readonly<Record<string, string>>,
) {
	const major =
		/(?:^|[\s^~=>v])(\d+)/.exec(
			(commandVersions.node ?? "").replace(/<=?\s*\S+/g, ""),
		)?.[1] ?? `${runtimes.node.minimumMajor}`;

	return {
		name: typesNode.name,
		version: `^${major}.0.0`,
		catalog: catalogNames[typesNode.group],
	};
}

export function versionsOf(name: string): ReadonlySet<string> {
	const entries: ReadonlyArray<CatalogEntry> = [
		...Object.values(versions),
		...variants.flatMap((variant) => Object.values(variant.entries)),
	];

	return new Set(
		entries
			.filter((entry) => entry.name === name)
			.map((entry) => entry.version),
	);
}

const entriesByName = new Map<string, CatalogEntry>(
	Object.values(versions).map((entry: CatalogEntry) => [entry.name, entry]),
);

export function catalogGroupOf(name: string): CatalogGroup | undefined {
	return name === typesNode.name
		? typesNode.group
		: entriesByName.get(name)?.group;
}

export function approvedBuilds(
	referenced: ReadonlySet<string>,
): ReadonlyArray<string> {
	const approved = new Set(
		[...referenced].flatMap((name) => entriesByName.get(name)?.builds ?? []),
	);

	return [...approved].sort((left, right) => left.localeCompare(right));
}
