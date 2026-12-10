import type {
	AddonDefinition,
	CatalogMode,
	PackageManager,
	Runtime,
} from "@ryuugg/core";
import type { WebAppConfig } from "./web-apps";

export function defineChoices<const T extends Record<string, string>>(
	definitions: T,
	options?: {
		aliases?: Readonly<Record<string, keyof T & string>>;
		unavailable?: ReadonlyArray<keyof T & string>;
	},
) {
	type ChoiceId = keyof T & string;

	const ids: ReadonlyArray<ChoiceId> = Object.keys(definitions).filter(
		(id): id is ChoiceId => Object.hasOwn(definitions, id),
	);

	const read = (id: ChoiceId) => {
		const value = definitions[id];
		if (value === undefined) throw new Error(`Missing Choice: ${id}`);
		return value;
	};

	const fold = (value: string) => value.normalize("NFKC").toLowerCase();
	const byValue = new Map<string, ChoiceId>();
	function register(value: string, id: ChoiceId) {
		const key = fold(value);
		const existing = byValue.get(key);
		if (existing !== undefined && existing !== id)
			throw new Error(`Choice Collision: ${key}`);

		byValue.set(key, id);
	}

	for (const id of ids) {
		register(id, id);
		register(read(id), id);
	}

	for (const [alias, id] of Object.entries(options?.aliases ?? {}))
		register(alias, id);

	const unavailable = new Set(options?.unavailable ?? []);
	function normalize(value: unknown): ChoiceId | undefined {
		if (typeof value !== "string") return undefined;
		return byValue.get(fold(value));
	}

	function label(id: ChoiceId): T[ChoiceId] {
		return read(id);
	}

	function available(id: ChoiceId): boolean {
		return !unavailable.has(id);
	}

	return {
		available,
		availableIds: ids.filter(available),
		definitions,
		ids,
		label,
		normalize,
	};
}

export const platforms = defineChoices(
	{ web: "Web", desktop: "Desktop", mobile: "Mobile" } as const,
	{ unavailable: ["desktop"] },
);

export type Platform = keyof typeof platforms.definitions;

export const projectRuntimes = defineChoices(
	{ "Node.js": "Node.js", Bun: "Bun", Deno: "Deno" } as const satisfies Record<
		Runtime,
		Runtime
	>,
	{
		aliases: { node: "Node.js" },
		unavailable: ["Bun", "Deno"],
	},
);

export const authMethods = defineChoices({
	"email-password": "Email and password",
	google: "Google",
	apple: "Apple",
	passkey: "Passkey",
	"email-otp": "Email OTP",
	"magic-link": "Magic link",
});

export type AuthMethod = keyof typeof authMethods.definitions;

export const authPlugins = defineChoices({
	"two-factor": "Two-factor",
	username: "Username",
	admin: "Admin",
	organization: "Organization",
	polar: "Polar",
});

export type AuthPlugin = keyof typeof authPlugins.definitions;

export const webFrameworks = defineChoices({
	nextjs: "Next.js",
	"react-router": "React Router",
	"tanstack-router": "TanStack Router",
	"tanstack-start": "TanStack Start",
} as const);

export type WebFramework = keyof typeof webFrameworks.definitions;

export const backends = defineChoices(
	{
		self: "Same app",
		convex: "Convex",
		hono: "Hono",
		elysia: "Elysia",
		uwebsockets: "µWebSockets",
		fastify: "Fastify",
		express: "Express",
	} as const,
	{
		aliases: { nextjs: "self", "next.js": "self" },
		unavailable: ["convex", "elysia", "uwebsockets"],
	},
);

export type Backend = keyof typeof backends.definitions;

export const rpcProviders = defineChoices({
	trpc: "tRPC",
	orpc: "oRPC",
} as const);

export type RpcProvider = keyof typeof rpcProviders.definitions;

export const databases = defineChoices({
	mysql: "MySQL",
	postgresql: "PostgreSQL",
	sqlite: "SQLite",
} as const);

export type Database = keyof typeof databases.definitions;

export const orms = defineChoices({
	drizzle: "Drizzle ORM",
	prisma: "Prisma",
} as const);

export type Orm = keyof typeof orms.definitions;

export const authenticationProviders = defineChoices(
	{
		"better-auth": "Better Auth",
		authjs: "Auth.js",
		workos: "WorkOS",
		clerk: "Clerk",
	} as const,
	{ unavailable: ["authjs", "workos", "clerk"] },
);

export type AuthenticationProvider =
	keyof typeof authenticationProviders.definitions;

export const emailProviders = defineChoices({
	resend: "Resend",
	postmark: "Postmark",
	smtp: "SMTP",
} as const);

export type EmailProvider = keyof typeof emailProviders.definitions;

export const styleFrameworks = defineChoices(
	{ tailwind: "Tailwind CSS", unocss: "UnoCSS" } as const,
	{ unavailable: ["unocss"] },
);

export type StyleFramework = keyof typeof styleFrameworks.definitions;

export const uiLibraries = defineChoices({
	"base-ui": "Base UI",
	radix: "Radix UI",
} as const);

export type UiLibrary = keyof typeof uiLibraries.definitions;

export const linters = defineChoices(
	{
		biome: "Biome",
		oxc: "Oxc",
		"eslint-prettier": "ESLint + Prettier",
	} as const,
	{ unavailable: ["eslint-prettier"] },
);

export type Linter = keyof typeof linters.definitions;

export const catalogs = defineChoices({
	flat: "Flat",
	scoped: "Scoped",
	none: "None",
} as const satisfies Record<CatalogMode, string>);

export type Catalogs = keyof typeof catalogs.definitions;

export const databaseProviders = defineChoices({
	planetscale: "PlanetScale",
	neon: "Neon",
	nile: "Nile",
	supabase: "Supabase",
	"prisma-postgres": "Prisma Postgres",
	turso: "Turso",
} as const);

export type DatabaseProvider = keyof typeof databaseProviders.definitions;

export const desktopFrameworks = defineChoices({
	electron: "Electron",
	tauri: "Tauri",
} as const);

export type DesktopFramework = keyof typeof desktopFrameworks.definitions;

export const mobileFrameworks = defineChoices(
	{
		expo: "Expo",
		"react-native": "React Native",
	} as const,
	{ unavailable: ["react-native"] },
);

export type MobileFramework = keyof typeof mobileFrameworks.definitions;

export const nativeStyleFrameworks = defineChoices(
	{
		nativewind: "NativeWind",
		tamagui: "Tamagui",
		unistyles: "Unistyles",
	} as const,
	{ unavailable: ["tamagui", "unistyles"] },
);

export type NativeStyleFramework =
	keyof typeof nativeStyleFrameworks.definitions;

export const optionalAddons = defineChoices({
	commitlint: "commitlint",
	"github-ci": "GitHub CI",
	lefthook: "Lefthook",
	shared: "Shared Package",
	vitest: "Vitest",
	vscode: "VS Code",
	worker: "Worker",
} as const);

export type OptionalAddon = keyof typeof optionalAddons.definitions;

export const recommendedAddons: ReadonlyArray<OptionalAddon> = [
	"commitlint",
	"github-ci",
	"lefthook",
	"vscode",
];

export function hasAddon(config: ForgeConfig, addon: OptionalAddon): boolean {
	return config.addons?.includes(addon) ?? false;
}

export function withAddon(config: ForgeConfig, addon: string): ForgeConfig {
	const normalized = optionalAddons.normalize(addon);
	if (normalized === undefined || hasAddon(config, normalized)) return config;
	return { ...config, addons: [...(config.addons ?? []), normalized] };
}

export function withoutAddon(config: ForgeConfig, addon: string): ForgeConfig {
	const normalized = optionalAddons.normalize(addon);
	if (normalized === undefined || !hasAddon(config, normalized)) return config;

	return {
		...config,
		addons: (config.addons ?? []).filter((entry) => entry !== normalized),
	};
}

export const addonConfigBindings: Readonly<
	Record<string, Partial<ForgeConfig>>
> = {
	"better-auth": { authentication: "better-auth" },
	biome: { linter: "biome" },
	oxc: { linter: "oxc" },
	drizzle: { orm: "drizzle" },
	prisma: { orm: "prisma" },
	nativewind: { nativeStyleFramework: "nativewind" },
	tailwind: { style: "tailwind" },
	trpc: { rpc: "trpc" },
	orpc: { rpc: "orpc" },
};

const addonDependentFields: Readonly<Record<string, ReadonlyArray<string>>> = {
	"better-auth": ["authMethods", "authPlugins"],
};

export function configWithInstall(
	config: ForgeConfig,
	addonId: string,
): ForgeConfig {
	const binding = addonConfigBindings[addonId];
	if (binding === undefined) return withAddon(config, addonId);
	return { ...config, ...binding };
}

export function configWithoutInstall(
	config: ForgeConfig,
	addonId: string,
): ForgeConfig {
	if (addonId === "email") {
		const { emailProvider, ...rest } = config;
		return rest;
	}

	const binding = addonConfigBindings[addonId];
	if (binding === undefined) return withoutAddon(config, addonId);

	const next = { ...config };
	for (const [field, value] of Object.entries(binding))
		if (next[field] === value) delete next[field];

	for (const field of addonDependentFields[addonId] ?? []) delete next[field];

	return next;
}

export function configWithSwitch(
	config: ForgeConfig,
	holderId: string,
	addonId: string,
): ForgeConfig {
	return configWithInstall(configWithoutInstall(config, holderId), addonId);
}

export type InstallChange =
	| { readonly _tag: "Open" }
	| { readonly _tag: "Blocked"; readonly holderId: string }
	| { readonly _tag: "Switch"; readonly holderId: string };

export function installChange(
	addonId: string,
	installedIds: ReadonlyArray<string>,
	addons: ReadonlyArray<AddonDefinition<ForgeConfig>>,
): InstallChange {
	const binding = addonConfigBindings[addonId];
	if (binding === undefined) return { _tag: "Open" };

	const fields = Object.keys(binding);

	const holderId = Object.entries(addonConfigBindings).find(
		([id, other]) =>
			id !== addonId &&
			installedIds.includes(id) &&
			Object.keys(other).some((field) => fields.includes(field)),
	)?.[0];

	if (holderId === undefined) return { _tag: "Open" };

	const requested = addons.find((addon) => addon.id === addonId);
	const holder = addons.find((addon) => addon.id === holderId);
	const switchable =
		requested?.exclusive === true &&
		requested.switching !== undefined &&
		holder?.exclusive === true &&
		holder.switching !== undefined;

	return { _tag: switchable ? "Switch" : "Blocked", holderId };
}

export interface ForgeConfig {
	readonly [key: string]: unknown;
	readonly name?: string;
	readonly slug?: string;
	readonly path?: string;
	readonly runtime?: Runtime;
	readonly packageManager?: PackageManager;
	readonly catalogs?: Catalogs;
	readonly linter?: Linter;
	readonly platforms?: ReadonlyArray<Platform>;
	readonly web?: WebFramework;
	readonly webName?: string;
	readonly webApps?: ReadonlyArray<WebAppConfig>;
	readonly backend?: Backend;
	readonly rpc?: RpcProvider;
	readonly orm?: Orm;
	readonly authentication?: AuthenticationProvider;
	readonly authMethods?: ReadonlyArray<AuthMethod>;
	readonly authPlugins?: ReadonlyArray<AuthPlugin>;
	readonly emailProvider?: EmailProvider;
	readonly database?: Database;
	readonly databaseProvider?: DatabaseProvider;
	readonly style?: StyleFramework;
	readonly uiLibrary?: UiLibrary;
	readonly desktop?: DesktopFramework;
	readonly mobile?: MobileFramework;
	readonly nativeStyleFramework?: NativeStyleFramework;
	readonly addons?: ReadonlyArray<OptionalAddon>;
}
