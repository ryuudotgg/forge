import type { AdapterContext } from "@ryuugg/core";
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
import type { ForgeConfig } from "../../config";
import { deps } from "../../deps";
import { expoFramework } from "../../frameworks/expo";
import { nextjsFramework } from "../../frameworks/nextjs";
import { reactRouterFramework } from "../../frameworks/react-router";
import { tanstackRouterFramework } from "../../frameworks/tanstack-router";
import { tanstackStartFramework } from "../../frameworks/tanstack-start";
import { deriveAssetAdapters } from "../../registry/asset-adapters";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { templates } from "../../template";
import { primaryWebAppName, webAppInstances } from "../../web-apps";
import { renderHeadersFromRequest } from "../headers";
import { apiRecipes } from "../templates";
import {
	trpcRecipeMarkers,
	trpcRouteMarkers,
	trpcWebDependencies,
} from "./shared";

export const trpcAssets = defineAddonAssets({
	addon: "trpc",
	assets: [
		sharedAsset("query-client", {
			recipe: apiRecipes["trpc/web/query-client.ts"],
			destination: inSourceRoot("trpc/query-client.ts"),
		}),
		variantAsset("server", {
			destination: inSourceRoot("trpc/server.ts"),
			variants: {
				nextjs: apiRecipes["trpc/rsc/server.ts"],
				"react-router": apiRecipes["trpc/request/server.ts"],
				"tanstack-router": apiRecipes["trpc/request/server.ts"],
				"tanstack-start": apiRecipes["trpc/request/server.ts"],
			},
		}),
		variantAsset("react", {
			destination: inSourceRoot("trpc/react.tsx"),
			variants: {
				nextjs: apiRecipes["trpc/rsc/react.tsx"],
				"react-router": apiRecipes["trpc/vite/react.tsx"],
				"tanstack-router": apiRecipes["trpc/vite/react.tsx"],
				"tanstack-start": apiRecipes["trpc/vite/react.tsx"],
			},
		}),
		slotAsset("trpc", {
			variants: {
				nextjs: apiRecipes["trpc/routes/nextjs/route.ts"],
				"react-router": apiRecipes["trpc/routes/react-router/api.trpc.$.ts"],
				"tanstack-start": apiRecipes["trpc/routes/tanstack-start/$.ts"],
			},
		}),
	],
});

// The web frameworks that can render the tRPC client, whether they host the
// API themselves or talk to a standalone backend.
const trpcWebFrameworks = [
	nextjsFramework,
	reactRouterFramework,
	tanstackRouterFramework,
	tanstackStartFramework,
];

function trpcWebFramework(config: ForgeConfig) {
	return trpcWebFrameworks.find((framework) => framework.id === config.web);
}

export const trpcAdapters = deriveAssetAdapters({
	assets: trpcAssets,
	frameworks: [nextjsFramework, reactRouterFramework, tanstackStartFramework],
	requiredSlots: ["trpc"],
	values: (context: AdapterContext<ResolvedForgeConfig>) =>
		trpcRecipeMarkers(context.config, context.framework, false),
	target: (_asset, context) => moduleTarget(context.module),
	after: ({ config, module }) => [
		surfaceDependencies(
			moduleTarget(module),
			"packageJson",
			trpcWebDependencies(config.slug),
		),
		...expoTrpcClientContributions(config),
		...secondaryTrpcClients(config),
		...secondaryTrpcDependencies(config),
	],
});

export const trpcFetchAssets = defineAddonAssets({
	addon: "trpc",
	assets: [
		slotAsset("trpc", {
			variants: {
				hono: apiRecipes["trpc/routes/hono/trpc.ts"],
				elysia: apiRecipes["trpc/routes/elysia/trpc.ts"],
			},
		}),
	],
});

export const trpcFetchAdapters = deriveAssetAdapters({
	assets: trpcFetchAssets,
	requiredSlots: ["trpc"],
	values: ({ config }: AdapterContext<ResolvedForgeConfig>) =>
		trpcRouteMarkers(config),
	target: (_asset, context) => moduleTarget(context.module),
	before: ({ config }) => standaloneTrpcClient(config),
	after: ({ config, module, framework }) => {
		const slug = config.slug;
		return [
			surfaceDependencies(moduleTarget(module), "packageJson", [
				{ name: `@${slug}/trpc`, version: "workspace:*", type: "dependencies" },
				...(framework.id === "hono"
					? [{ ...deps.honoTrpcServer, type: "dependencies" as const }]
					: []),
				{ ...deps.trpcServer, type: "dependencies" },
			]),
			...standaloneTrpcWebDependencies(config),
		];
	},
});

export const trpcFastifyAssets = defineAddonAssets({
	addon: "trpc",
	assets: [
		slotAsset("trpc", {
			variants: { fastify: apiRecipes["trpc/routes/fastify/trpc.ts"] },
		}),
	],
});

export const trpcFastifyAdapters = deriveAssetAdapters({
	assets: trpcFastifyAssets,
	requiredSlots: ["trpc"],
	values: ({ config }: AdapterContext<ResolvedForgeConfig>) => ({
		...trpcRouteMarkers(config),
		AUTH_ARG:
			config.authentication === "better-auth" ? "          auth,\n" : "",
		HEADERS_FROM_REQUEST: renderHeadersFromRequest("FastifyRequest"),
	}),
	target: (_asset, context) => moduleTarget(context.module),
	before: ({ config }) => standaloneTrpcClient(config),
	after: ({ config, module }) => {
		const slug = config.slug;
		return [
			surfaceDependencies(moduleTarget(module), "packageJson", [
				{ name: `@${slug}/trpc`, version: "workspace:*", type: "dependencies" },
				{ ...deps.trpcServer, type: "dependencies" },
			]),
			...standaloneTrpcWebDependencies(config),
		];
	},
});

export const trpcExpressAssets = defineAddonAssets({
	addon: "trpc",
	assets: [
		slotAsset("trpc", {
			variants: { express: apiRecipes["trpc/routes/express/trpc.ts"] },
		}),
	],
});

export const trpcExpressAdapters = deriveAssetAdapters({
	assets: trpcExpressAssets,
	requiredSlots: ["trpc"],
	values: ({ config }: AdapterContext<ResolvedForgeConfig>) => ({
		...trpcRouteMarkers(config),
		AUTH_ARG:
			config.authentication === "better-auth" ? "          auth,\n" : "",
		HEADERS_FROM_REQUEST: renderHeadersFromRequest("Request"),
	}),
	target: (_asset, context) => moduleTarget(context.module),
	before: ({ config }) => standaloneTrpcClient(config),
	after: ({ config, module }) => {
		const slug = config.slug;
		return [
			surfaceDependencies(moduleTarget(module), "packageJson", [
				{ name: `@${slug}/trpc`, version: "workspace:*", type: "dependencies" },
				{ ...deps.trpcServer, type: "dependencies" },
			]),
			...standaloneTrpcWebDependencies(config),
		];
	},
});

export const trpcExpoAssets = defineAddonAssets({
	addon: "trpc",
	assets: [
		sharedAsset("expo-client", {
			recipe: apiRecipes["trpc/expo/client.ts"],
			destination: inSourceRoot("lib/trpc.ts"),
		}),
	],
});

export function expoTrpcClientContributions(config: ResolvedForgeConfig) {
	if (config.mobile !== "expo") return [];

	const markers = {
		SLUG: config.slug,
		AUTH_IMPORT:
			config.authentication === "better-auth"
				? 'import { authClient } from "./auth-client";\n'
				: "",
		AUTH_HEADERS:
			config.authentication === "better-auth"
				? "      async headers() {\n        const cookies = await authClient.getCookie();\n        return cookies ? { Cookie: cookies } : {};\n      },\n"
				: "",
	};

	const asset = trpcExpoAssets.assets[0];
	const rendered = renderAsset(trpcExpoAssets, asset, expoFramework, {
		source: templates,
		values: markers,
		slots: {},
	});

	const target = ensuredModuleTarget("mobile");
	return [
		leafTextFile(target, rendered.destination, rendered.content),
		surfaceDependencies(target, "packageJson", [
			{
				name: `@${markers.SLUG}/trpc`,
				version: "workspace:*",
				type: "dependencies",
			},
			{ ...deps.trpcClient, type: "dependencies" },
			{ ...deps.trpcServer, type: "dependencies" },
			{ ...deps.tanstackReactQuery, type: "dependencies" },
			{ ...deps.superjson, type: "dependencies" },
		]),
	];
}

function standaloneTrpcClient(config: ResolvedForgeConfig) {
	const webFramework = trpcWebFramework(config);
	if (webFramework === undefined)
		return [
			...expoTrpcClientContributions(config),
			...secondaryTrpcClients(config),
		];

	const markers = trpcRecipeMarkers(config, webFramework, true);

	return [
		...trpcAssets.assets
			.filter(
				(asset) =>
					asset._tag !== "SlotAssetDefinition" && asset.name !== "server",
			)
			.map((asset) => {
				const rendered = renderAsset(trpcAssets, asset, webFramework, {
					source: templates,
					values: markers,
					slots: {},
				});

				return leafTextFile(
					ensuredModuleTarget(primaryWebAppName(config)),
					rendered.destination,
					rendered.content,
				);
			}),
		...expoTrpcClientContributions(config),
		...secondaryTrpcClients(config),
	];
}

function standaloneTrpcWebDependencies(config: ResolvedForgeConfig) {
	if (trpcWebFramework(config) === undefined)
		return secondaryTrpcDependencies(config);

	return [
		surfaceDependencies(
			ensuredModuleTarget(primaryWebAppName(config)),
			"packageJson",
			trpcWebDependencies(config.slug),
		),
		...secondaryTrpcDependencies(config),
	];
}

function secondaryTrpcClients(config: ResolvedForgeConfig) {
	return webAppInstances(config)
		.filter((instance) => instance.client === true)
		.flatMap((instance) => {
			const framework = trpcWebFrameworks.find(
				(entry) => entry.id === instance.framework,
			);

			if (framework === undefined) return [];

			const markers = trpcRecipeMarkers(config, framework, true);
			return trpcAssets.assets
				.filter(
					(asset) =>
						asset._tag !== "SlotAssetDefinition" && asset.name !== "server",
				)
				.map((asset) => {
					const rendered = renderAsset(trpcAssets, asset, framework, {
						source: templates,
						values: markers,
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

function secondaryTrpcDependencies(config: ResolvedForgeConfig) {
	return webAppInstances(config)
		.filter((instance) => instance.client === true)
		.map((instance) =>
			surfaceDependencies(
				ensuredModuleTarget(instance.key),
				"packageJson",
				trpcWebDependencies(config.slug),
			),
		);
}
