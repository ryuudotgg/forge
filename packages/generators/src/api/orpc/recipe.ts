import type {
	AdapterContext,
	AdapterModule,
	FrameworkDefinition,
	FrameworkId,
} from "@ryuugg/core";
import {
	defineAddonAssets,
	ensuredModuleTarget,
	inSourceRoot,
	leafTextFile,
	moduleTarget,
	renderAsset,
	sharedAsset,
	slotAsset,
	surfaceDependencies,
	variantAsset,
} from "@ryuugg/core";
import { corsRouteValues } from "../../client-cors";
import type { ForgeConfig } from "../../config";
import { deps } from "../../deps";
import { expoFramework } from "../../frameworks/expo";
import { nextjsFramework } from "../../frameworks/nextjs";
import { reactRouterFramework } from "../../frameworks/react-router";
import { tanstackRouterFramework } from "../../frameworks/tanstack-router";
import { tanstackStartFramework } from "../../frameworks/tanstack-start";
import { deriveAssetAdapters } from "../../registry/asset-adapters";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { projectHeading, templates } from "../../template";
import { primaryWebAppName, webAppInstances } from "../../web-apps";
import { renderHeadersFromRequest } from "../headers";
import { apiRecipes } from "../templates";
import { renderOrpcTemplate } from "./shared";

export const orpcWebAssets = defineAddonAssets({
	addon: "orpc",
	assets: [
		sharedAsset("client", {
			recipe: apiRecipes["orpc/web/client.ts"],
			destination: inSourceRoot("orpc/client.ts"),
		}),
		sharedAsset("react", {
			recipe: apiRecipes["orpc/web/react.tsx"],
			destination: inSourceRoot("orpc/react.tsx"),
		}),
	],
});

const orpcWebFrameworks = [
	nextjsFramework,
	reactRouterFramework,
	tanstackRouterFramework,
	tanstackStartFramework,
];

function orpcWebFramework(config: ForgeConfig) {
	return orpcWebFrameworks.find((framework) => framework.id === config.web);
}

const orpcStandaloneRequestTypes: Readonly<
	Record<string, "FastifyRequest" | "Request">
> = { fastify: "FastifyRequest" };

export const orpcStandaloneAssets = defineAddonAssets({
	addon: "orpc",
	assets: [
		slotAsset("orpc", {
			variants: {
				hono: apiRecipes["orpc/routes/hono/orpc.ts"],
				elysia: apiRecipes["orpc/routes/elysia/orpc.ts"],
				express: apiRecipes["orpc/routes/express/orpc.ts"],
				fastify: apiRecipes["orpc/routes/fastify/orpc.ts"],
			},
		}),
	],
});

export const orpcRequestAssets = defineAddonAssets({
	addon: "orpc",
	assets: [
		sharedAsset("server", {
			recipe: apiRecipes["orpc/request/server.ts"],
			destination: inSourceRoot("orpc/server.ts"),
		}),
		slotAsset("orpc", {
			variants: {
				"react-router": apiRecipes["orpc/routes/react-router/api.orpc.$.ts"],
				"tanstack-start": apiRecipes["orpc/routes/tanstack-start/$.ts"],
			},
		}),
	],
});

export const orpcNextjsAssets = defineAddonAssets({
	addon: "orpc",
	assets: [
		variantAsset("health", {
			variants: { nextjs: apiRecipes["orpc/rsc/health.tsx"] },
			destination: inSourceRoot("orpc/health.tsx"),
		}),
		slotAsset("orpc", {
			variants: { nextjs: apiRecipes["orpc/routes/nextjs/route.ts"] },
		}),
	],
});

export const orpcNextjsAdapters = deriveAssetAdapters({
	assets: orpcNextjsAssets,
	frameworks: [nextjsFramework],
	requiredSlots: ["orpc"],
	values: ({ config }: AdapterContext<ResolvedForgeConfig>) => ({
		SLUG: config.slug,
	}),
	target: (_asset, context) => moduleTarget(context.module),
	before: ({ config, framework, module }) => [
		...orpcRequestClientFiles(config, framework, module),
		leafTextFile(
			moduleTarget(module),
			"orpc/server.ts",
			renderOrpcTemplate(config, "rsc/server.ts"),
		),
	],
	after: ({ config, module }) => [
		leafTextFile(
			moduleTarget(module),
			"app/orpc-example/page.tsx",
			templates.render(apiRecipes["orpc/rsc/page.tsx"], {
				PROJECT_HEADING: projectHeading(config.name),
			}),
		),
		surfaceDependencies(moduleTarget(module), "packageJson", [
			{
				name: `@${config.slug}/orpc`,
				version: "workspace:*",
				type: "dependencies",
			},
			{ ...deps.orpcClient, type: "dependencies" },
			{ ...deps.orpcServer, type: "dependencies" },
			{ ...deps.orpcTanstackQuery, type: "dependencies" },
			{ ...deps.tanstackReactQuery, type: "dependencies" },
		]),
		...expoOrpcClientContributions(config),
		...secondaryOrpcClients(config),
		...secondaryOrpcDependencies(config),
	],
});

export const orpcRequestAdapters = deriveAssetAdapters({
	assets: orpcRequestAssets,
	frameworks: [reactRouterFramework, tanstackStartFramework],
	requiredSlots: ["orpc"],
	values: ({ config, framework }: AdapterContext<ResolvedForgeConfig>) => ({
		SLUG: config.slug,
		...corsRouteValues(config, framework.id),
	}),
	target: (_asset, context) => moduleTarget(context.module),
	before: ({ config, framework, module }) =>
		orpcRequestClientFiles(config, framework, module),
	after: ({ config, framework, module }) => [
		...(framework.id === "tanstack-start"
			? [
					leafTextFile(
						moduleTarget(module),
						"src/routes/orpc-example.tsx",
						templates.render(
							config.authentication === "better-auth"
								? apiRecipes["orpc/routes/tanstack-start/orpc-example.auth.tsx"]
								: apiRecipes["orpc/routes/tanstack-start/orpc-example.tsx"],
							{ PROJECT_HEADING: projectHeading(config.name) },
						),
					),
				]
			: []),
		surfaceDependencies(moduleTarget(module), "packageJson", [
			{
				name: `@${config.slug}/orpc`,
				version: "workspace:*",
				type: "dependencies",
			},
			{ ...deps.orpcClient, type: "dependencies" },
			{ ...deps.orpcServer, type: "dependencies" },
			{ ...deps.orpcTanstackQuery, type: "dependencies" },
			{ ...deps.tanstackReactQuery, type: "dependencies" },
		]),
		...expoOrpcClientContributions(config),
		...secondaryOrpcClients(config),
		...secondaryOrpcDependencies(config),
	],
});

export const orpcStandaloneAdapters = deriveAssetAdapters({
	assets: orpcStandaloneAssets,
	requiredSlots: ["orpc"],
	values: ({ config, framework }: AdapterContext<ResolvedForgeConfig>) => ({
		SLUG: config.slug,
		HEADERS_FROM_REQUEST: renderHeadersFromRequest(
			orpcStandaloneRequestTypes[framework.id] ?? "Request",
		),
		LIMIT_BODY: templates
			.render(apiRecipes["orpc/limit-body.ts"], {})
			.trimEnd(),
	}),
	target: (_asset, context) => moduleTarget(context.module),
	before: ({ config }) => {
		const framework = orpcWebFramework(config);
		if (framework === undefined) return secondaryOrpcClients(config);

		return [
			...orpcWebAssets.assets.map((asset) => {
				const rendered = renderAsset(orpcWebAssets, asset, framework, {
					source: templates,
					values: {
						SLUG: config.slug,
						ENV_IMPORT: framework.id === "nextjs" ? "../env" : "../../env",
						SERVER_URL: `${framework.clientEnvPrefix ?? "VITE_"}SERVER_URL`,
						CLIENT_DIRECTIVE:
							framework.id === "nextjs" ? '"use client";\n\n' : "",
					},
					slots: {},
				});

				return leafTextFile(
					ensuredModuleTarget(primaryWebAppName(config)),
					rendered.destination,
					rendered.content,
				);
			}),
			...secondaryOrpcClients(config),
		];
	},
	after: ({ config, module }) => {
		const slug = config.slug;
		return [
			surfaceDependencies(moduleTarget(module), "packageJson", [
				{ name: `@${slug}/orpc`, version: "workspace:*", type: "dependencies" },
				{ ...deps.orpcServer, type: "dependencies" },
			]),
			...(orpcWebFramework(config) !== undefined
				? [
						surfaceDependencies(
							ensuredModuleTarget(primaryWebAppName(config)),
							"packageJson",
							[
								{
									name: `@${slug}/orpc`,
									version: "workspace:*",
									type: "dependencies",
								},
								{ ...deps.orpcClient, type: "dependencies" },
								{ ...deps.orpcServer, type: "dependencies" },
								{ ...deps.orpcTanstackQuery, type: "dependencies" },
								{ ...deps.tanstackReactQuery, type: "dependencies" },
							],
						),
					]
				: []),
			...expoOrpcClientContributions(config),
			...secondaryOrpcDependencies(config),
		];
	},
});

export const orpcExpoAssets = defineAddonAssets({
	addon: "orpc",
	assets: [
		sharedAsset("expo-client", {
			recipe: apiRecipes["orpc/expo/client.ts"],
			destination: inSourceRoot("lib/orpc.ts"),
		}),
	],
});

export function expoOrpcClientContributions(config: ResolvedForgeConfig) {
	if (config.mobile !== "expo") return [];

	const markers = {
		SLUG: config.slug,
		AUTH_IMPORT:
			config.authentication === "better-auth"
				? 'import { authClient } from "./auth-client";\n'
				: "",
		AUTH_HEADERS:
			config.authentication === "better-auth"
				? "  async headers() {\n    const cookies = await authClient.getCookie();\n    return cookies ? { Cookie: cookies } : {};\n  },\n"
				: "",
	};

	const asset = orpcExpoAssets.assets[0];
	const rendered = renderAsset(orpcExpoAssets, asset, expoFramework, {
		source: templates,
		values: markers,
		slots: {},
	});

	const target = ensuredModuleTarget("mobile");
	return [
		leafTextFile(target, rendered.destination, rendered.content),
		surfaceDependencies(target, "packageJson", [
			{
				name: `@${markers.SLUG}/orpc`,
				version: "workspace:*",
				type: "dependencies",
			},
			{ ...deps.orpcClient, type: "dependencies" },
			{ ...deps.orpcServer, type: "dependencies" },
		]),
	];
}

function orpcRequestClient(
	config: ResolvedForgeConfig,
	framework: FrameworkId,
) {
	if (framework === "tanstack-start")
		return renderOrpcTemplate(config, "request/client.tanstack-start.ts");

	const serverClient = framework === "nextjs";
	return templates.render(apiRecipes["orpc/request/client.ts"], {
		SLUG: config.slug,
		SERVER_CLIENT: serverClient
			? templates.render(apiRecipes["orpc/request/client.nextjs.ts"], {})
			: "",
		SERVER_CLIENT_FALLBACK: serverClient ? "\n  globalThis.$client ??" : "",
	});
}

function orpcRequestClientFiles(
	config: ResolvedForgeConfig,
	framework: FrameworkDefinition,
	module: AdapterModule,
) {
	const orpcPath = (name: string) =>
		framework.sourceRoot.length === 0
			? `orpc/${name}`
			: `${framework.sourceRoot}/orpc/${name}`;

	return [
		leafTextFile(
			moduleTarget(module),
			orpcPath("client.ts"),
			orpcRequestClient(config, framework.id),
		),
		leafTextFile(
			moduleTarget(module),
			orpcPath("react.tsx"),
			templates.render(apiRecipes["orpc/web/react.tsx"], {
				CLIENT_DIRECTIVE: framework.id === "nextjs" ? '"use client";\n\n' : "",
			}),
		),
	];
}

function secondaryOrpcClients(config: ResolvedForgeConfig) {
	return webAppInstances(config)
		.filter((instance) => instance.client === true)
		.flatMap((instance) => {
			const framework = orpcWebFrameworks.find(
				(entry) => entry.id === instance.framework,
			);

			if (framework === undefined) return [];

			return orpcWebAssets.assets.map((asset) => {
				const rendered = renderAsset(orpcWebAssets, asset, framework, {
					source: templates,
					values: {
						SLUG: config.slug,
						ENV_IMPORT: framework.id === "nextjs" ? "../env" : "../../env",
						SERVER_URL: `${framework.clientEnvPrefix ?? "VITE_"}SERVER_URL`,
						CLIENT_DIRECTIVE:
							framework.id === "nextjs" ? '"use client";\n\n' : "",
					},
					slots: {},
				});

				return leafTextFile(
					ensuredModuleTarget(instance.key),
					rendered.destination,
					rendered.content,
				);
			});
		});
}

function secondaryOrpcDependencies(config: ResolvedForgeConfig) {
	const slug = config.slug;
	return webAppInstances(config)
		.filter((instance) => instance.client === true)
		.map((instance) =>
			surfaceDependencies(ensuredModuleTarget(instance.key), "packageJson", [
				{ name: `@${slug}/orpc`, version: "workspace:*", type: "dependencies" },
				{ ...deps.orpcClient, type: "dependencies" },
				{ ...deps.orpcServer, type: "dependencies" },
				{ ...deps.orpcTanstackQuery, type: "dependencies" },
				{ ...deps.tanstackReactQuery, type: "dependencies" },
			]),
		);
}
