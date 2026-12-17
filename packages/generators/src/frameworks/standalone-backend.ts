import {
	defineFramework,
	defineTemplate,
	ensureAppModule,
	ensuredModuleTarget,
	type FrameworkDefinition,
	leafTextFile,
	type PackageManagerId,
	projectTarget,
	Refusal,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceScripts,
	type TemplateDefinition,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { envFileLine } from "../data/providers";
import { deps } from "../deps";
import {
	corsAllowedHeaders,
	secondaryClientOrigins,
	serverEnvOriginValues,
	standaloneApiOrigin,
	standaloneBackendKey,
	webDevOrigin,
} from "../origins";
import { pmRun } from "../pm";
import { backendIssue } from "../registry/backend-support";
import {
	type Catalogued,
	catalogued,
	type FrameworkCatalogText,
	type FrameworkCell,
} from "../registry/types";
import { redisUrl, serverField } from "../required-env";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { type catalogRef, typesNodeRef } from "../versions";
import type { FrameworkRecipe, frameworkRecipes } from "./templates";

type PackageRef = ReturnType<typeof catalogRef>;

export type StandaloneRoute = "auth" | "orpc" | "trpc";

export interface StandaloneRoutes {
	readonly symbols: { readonly [Route in StandaloneRoute]: string };
	readonly mount: (symbol: string) => string;
}

type StandaloneHost = keyof typeof frameworkRecipes extends infer Path
	? Path extends `${infer Host}/src/app.ts`
		? Host
		: never
	: never;

export interface StandaloneRecipes {
	readonly app: FrameworkRecipe<`${StandaloneHost}/src/app.ts`>;
	readonly index: FrameworkRecipe<`${StandaloneHost}/src/index.ts`>;
	readonly env: FrameworkRecipe<`${StandaloneHost}/env.ts`>;
	readonly tsdownConfig: FrameworkRecipe<`${StandaloneHost}/tsdown.config.ts`>;
}

export interface StandaloneBackendSpec<Id extends string> {
	readonly id: Id;
	readonly name: string;
	readonly dependencies: ReadonlyArray<PackageRef>;
	readonly devDependencies: ReadonlyArray<PackageRef>;
	readonly routes: StandaloneRoutes;
	readonly allowedHeadersIndent?: string;
	readonly recipes: StandaloneRecipes;
}

export interface StandaloneBackend<Id extends string = string>
	extends FrameworkCell {
	readonly framework: Catalogued<FrameworkDefinition<Id>, FrameworkCatalogText>;
	readonly template: Catalogued<
		TemplateDefinition<ResolvedForgeConfig, `${Id}/base`, Id>
	>;
}

export const registeredRoutes: StandaloneRoutes = {
	symbols: {
		auth: "registerAuthRoutes",
		orpc: "registerOrpcRoutes",
		trpc: "registerTrpcRoutes",
	},
	mount: (symbol) => `${symbol}(app);\n`,
};

const slots = {
	api: "src/routes",
	trpc: "src/routes/trpc.ts",
	auth: "src/routes/auth.ts",
};

export function standaloneServerScripts(pm: PackageManagerId) {
	return {
		build: pmRun(pm, "with-env", "tsdown"),
		dev: "dotenv -e ../../.env -v NODE_ENV=development -- tsx watch src/index.ts",
		start: "dotenv -e ../../.env -v NODE_ENV=production -- node dist/index.js",
		typecheck: "tsc --noEmit",
		"with-env": "dotenv -e ../../.env --",
	};
}

export function defineStandaloneBackend<const Id extends string>(
	spec: StandaloneBackendSpec<Id>,
): StandaloneBackend<Id> {
	const templateId: `${Id}/base` = `${spec.id}/base`;

	const framework = catalogued<FrameworkDefinition<Id>, FrameworkCatalogText>(
		defineFramework({
			id: spec.id,
			buildOutputs: ["dist/**"],
			ignoreDirs: [],
			name: spec.name,
			sourceRoot: "src",
			slots: [...Object.keys(slots), "orpc"],
			tsconfigPreset: {
				name: spec.id,
				content: {
					$schema: "https://json.schemastore.org/tsconfig",
					display: spec.name,
					extends: "./base.json",
					compilerOptions: {
						lib: ["ESNext"],
						module: "ESNext",
						moduleResolution: "Bundler",
						types: ["node"],
					},
				},
			},
		}),
		{
			category: "backend",
			description: `Forge's first-party ${spec.name} backend framework for standalone Node.js API applications.`,
			keywords: ["api", "backend", "framework", "node", spec.id].sort(),
			summary: `Managed standalone ${spec.name} API host.`,
		},
	);

	const template = catalogued(
		defineTemplate<ResolvedForgeConfig, `${Id}/base`, Id>({
			id: templateId,
			framework: spec.id,
			name: "Base",
			version: 1,
			category: "backend",
			dependencies: [
				{ id: "root", type: "addon" },
				{ id: "typescript", type: "addon" },
			],
			when: (config) => config.backend === spec.id,
			contribute: ({ commandVersions, config }) =>
				contributions(spec, templateId, config, commandVersions),
		}),
		{
			description: `A production-ready ${spec.name} Node.js API host that composes with Forge server addons.`,
			keywords: ["api", "backend", "base", "node", "template", spec.id].sort(),
			summary: `Base standalone ${spec.name} backend template.`,
		},
	);

	return { framework, template };
}

function contributions<Id extends string>(
	spec: StandaloneBackendSpec<Id>,
	templateId: string,
	config: ResolvedForgeConfig,
	commandVersions: Readonly<Record<string, string>>,
) {
	const message = backendIssue(config);
	if (message !== undefined) throw new Refusal({ message });

	const slug = config.slug;
	const cache = hasAddon(config, "redis-cache");
	const cloudflare = hasAddon(config, "cloudflare-api");
	const usesAuth = config.authentication === "better-auth";

	const webOrigin = webDevOrigin(config);
	const serverOrigin = standaloneApiOrigin(config) ?? webOrigin;
	const envLines = [
		envFileLine("WEB_URL", webOrigin),
		...(secondaryClientOrigins(config).length > 0
			? [envFileLine("WEB_URLS", secondaryClientOrigins(config).join(","))]
			: []),
		envFileLine("VITE_SERVER_URL", serverOrigin),
		envFileLine("NEXT_PUBLIC_SERVER_URL", serverOrigin),
	];

	const rpcRoute =
		config.rpc === undefined ? undefined : spec.routes.symbols[config.rpc];

	const authRoute = spec.routes.symbols.auth;
	const app = templates.render(spec.recipes.app, {
		TRPC_IMPORT:
			rpcRoute !== undefined
				? `import { ${rpcRoute} } from "./routes/${config.rpc}.js";\n`
				: "",
		AUTH_IMPORT: usesAuth
			? `import { ${authRoute} } from "./routes/auth.js";\n`
			: "",
		TRPC_ROUTE: rpcRoute !== undefined ? spec.routes.mount(rpcRoute) : "",
		AUTH_ROUTE: usesAuth ? spec.routes.mount(authRoute) : "",
		ALLOWED_HEADERS: corsAllowedHeaders(
			config,
			spec.allowedHeadersIndent ?? "",
		),
	});

	const target = ensuredModuleTarget(standaloneBackendKey);
	return [
		ensureAppModule(standaloneBackendKey, "apps/server", {
			framework: spec.id,
			template: { id: templateId, version: 1 },
			slots:
				config.rpc === "orpc"
					? { ...slots, orpc: "src/routes/orpc.ts" }
					: slots,
		}),
		surfaceJson(target, "packageJson", {
			name: `@${slug}/server`,
			version: "0.1.0",
			private: true,
			type: "module",
		}),
		surfaceJson(target, "tsconfig", {
			extends: `@${slug}/tsconfig/${spec.id}.json`,
			compilerOptions: {
				paths: { "@/*": ["./src/*"] },
			},
			include: ["src"],
			exclude: ["node_modules", "dist"],
		}),
		surfaceDependencies(target, "packageJson", [
			...spec.dependencies.map((ref) => ({
				...ref,
				type: "dependencies" as const,
			})),
			{ ...deps.t3OssEnvCore, type: "dependencies" },
			{ ...deps.zod, type: "dependencies" },
			{
				name: `@${slug}/tsconfig`,
				version: "workspace:*",
				type: "devDependencies",
			},
			{ ...deps.dotenvCli, type: "dependencies" },
			{ ...deps.tsdown, type: "devDependencies" },
			{ ...deps.tsx, type: "devDependencies" },
			...spec.devDependencies.map((ref) => ({
				...ref,
				type: "devDependencies" as const,
			})),
			{ ...typesNodeRef(commandVersions), type: "devDependencies" },
			{ ...deps.typescript, type: "devDependencies" },
		]),
		surfaceScripts(target, "packageJson", standaloneServerScripts(config.pm)),
		surfaceLines(projectTarget(), "rootEnv", envLines, { section: spec.name }),
		surfaceLines(projectTarget(), "rootEnvExample", envLines, {
			section: spec.name,
		}),
		leafTextFile(
			target,
			"src/app.ts",
			cloudflare ? `${app.trimEnd()}\n` : app,
			cloudflare ? { update: "starter" } : {},
		),
		leafTextFile(
			target,
			"src/index.ts",
			templates.render(spec.recipes.index, {
				CACHE_IMPORT: cache ? 'import { closeCache } from "./cache.js";\n' : "",
				CLOSE_CACHE: cache ? "  closeCache();\n" : "",
			}),
		),
		leafTextFile(
			target,
			"env.ts",
			templates.render(spec.recipes.env, {
				...serverEnvOriginValues(config),
				REDIS_SCHEMA: cache ? `    ${serverField(redisUrl)}\n` : "",
			}),
		),
		leafTextFile(
			target,
			"tsdown.config.ts",
			templates.render(spec.recipes.tsdownConfig, { SLUG: slug }),
		),
	];
}
