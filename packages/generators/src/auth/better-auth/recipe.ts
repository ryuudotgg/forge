import type { AdapterContext } from "@ryuugg/core";
import {
	type Dependency,
	defineAddonAssets,
	ensuredModuleTarget,
	inModule,
	inSourceRoot,
	leafTextFile,
	moduleTarget,
	renderAsset,
	sharedAsset,
	slotAsset,
	slotPath,
	surfaceDependencies,
} from "@ryuugg/core";
import { corsRouteValues } from "../../client-cors";
import { deps } from "../../deps";
import { expoFramework, expoScheme } from "../../frameworks/expo";
import { nextjsFramework } from "../../frameworks/nextjs";
import { reactRouterFramework } from "../../frameworks/react-router";
import { tanstackStartFramework } from "../../frameworks/tanstack-start";
import { deriveAssetAdapters } from "../../registry/asset-adapters";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { templates } from "../../template";
import { catalogRef } from "../../versions";
import {
	authPluginBindings,
	authPluginImports,
	authPluginPackages,
} from "../plugins";
import { authRecipes } from "../templates";
import { betterAuthRecipeVars } from "./shared";

function betterAuthModuleDependencies(config: ResolvedForgeConfig) {
	const slug = config.slug;
	return [
		{
			name: `@${slug}/auth`,
			version: "workspace:*",
			type: "dependencies" as const,
		},
		{ ...catalogRef("betterAuth", config), type: "dependencies" as const },
	];
}

export const betterAuthAssets = defineAddonAssets({
	addon: "better-auth",
	assets: [
		sharedAsset("index-drizzle", {
			recipe: authRecipes["better-auth/packages/auth/src/index.drizzle.ts"],
			destination: inModule("src/index.drizzle.ts"),
		}),
		sharedAsset("index-prisma", {
			recipe: authRecipes["better-auth/packages/auth/src/index.prisma.ts"],
			destination: inModule("src/index.prisma.ts"),
		}),
		slotAsset("auth", {
			variants: {
				nextjs: authRecipes["better-auth/routes/nextjs/route.ts"],
				"react-router":
					authRecipes["better-auth/routes/react-router/api.auth.$.ts"],
				"tanstack-start": authRecipes["better-auth/routes/tanstack-start/$.ts"],
			},
		}),
	],
});

export const betterAuthAdapters = deriveAssetAdapters({
	assets: betterAuthAssets,
	frameworks: [nextjsFramework, reactRouterFramework, tanstackStartFramework],
	requiredSlots: ["auth"],
	values: (context: AdapterContext<ResolvedForgeConfig>) => {
		if (context.config.orm !== "drizzle" && context.config.orm !== "prisma")
			throw new Error(
				`Orm Required: better-auth adapter for ${context.framework.id}`,
			);

		return {
			...betterAuthRecipeVars(context.config, context.framework),
			...corsRouteValues(context.config, context.framework.id),
		};
	},
	include: (asset, { config }) =>
		asset._tag === "SlotAssetDefinition" ||
		asset.name === `index-${config.orm}`,
	target: (asset, context) =>
		asset._tag === "SlotAssetDefinition"
			? moduleTarget(context.module)
			: ensuredModuleTarget("auth"),
	path: (asset, _rendered, context) =>
		asset._tag === "SlotAssetDefinition"
			? slotPath(moduleTarget(context.module), asset.slot)
			: "src/index.ts",
	after: ({ config, module }) => [
		surfaceDependencies(
			moduleTarget(module),
			"packageJson",
			betterAuthModuleDependencies(config),
		),
		...expoAuthClientContributions(config),
	],
});

// Recipes claim one destination per framework, so the shared assets need
// distinct keys here even though `path` below rewrites both to src/index.ts.
export const betterAuthFetchAssets = defineAddonAssets({
	addon: "better-auth",
	assets: [
		sharedAsset("index-drizzle", {
			recipe: authRecipes["better-auth/packages/auth/src/index.drizzle.ts"],
			destination: inModule("src/hono-index.drizzle.ts"),
		}),
		sharedAsset("index-prisma", {
			recipe: authRecipes["better-auth/packages/auth/src/index.prisma.ts"],
			destination: inModule("src/hono-index.prisma.ts"),
		}),
		slotAsset("auth", {
			variants: {
				hono: authRecipes["better-auth/routes/hono/auth.ts"],
				elysia: authRecipes["better-auth/routes/elysia/auth.ts"],
			},
		}),
	],
});

export const betterAuthFetchAdapters = deriveAssetAdapters({
	assets: betterAuthFetchAssets,
	requiredSlots: ["auth"],
	values: ({ config, framework }: AdapterContext<ResolvedForgeConfig>) => ({
		...betterAuthRecipeVars(config, framework),
	}),
	include: (asset, { config }) =>
		asset._tag === "SlotAssetDefinition" ||
		asset.name === `index-${config.orm}`,
	target: (asset, context) =>
		asset._tag === "SlotAssetDefinition"
			? moduleTarget(context.module)
			: ensuredModuleTarget("auth"),
	path: (asset, _rendered, context) =>
		asset._tag === "SlotAssetDefinition"
			? slotPath(moduleTarget(context.module), asset.slot)
			: "src/index.ts",
	after: ({ config, module }) => [
		surfaceDependencies(
			moduleTarget(module),
			"packageJson",
			betterAuthModuleDependencies(config),
		),
		...expoAuthClientContributions(config),
	],
});

export const betterAuthFastifyAssets = defineAddonAssets({
	addon: "better-auth",
	assets: [
		sharedAsset("fastify-index-drizzle", {
			recipe: authRecipes["better-auth/packages/auth/src/index.drizzle.ts"],
			destination: inModule("src/fastify-index.drizzle.ts"),
		}),
		sharedAsset("fastify-index-prisma", {
			recipe: authRecipes["better-auth/packages/auth/src/index.prisma.ts"],
			destination: inModule("src/fastify-index.prisma.ts"),
		}),
		slotAsset("auth", {
			variants: { fastify: authRecipes["better-auth/routes/fastify/auth.ts"] },
		}),
	],
});

export const betterAuthFastifyAdapters = deriveAssetAdapters({
	assets: betterAuthFastifyAssets,
	requiredSlots: ["auth"],
	values: ({ config, framework }: AdapterContext<ResolvedForgeConfig>) =>
		betterAuthRecipeVars(config, framework),
	include: (asset, { config }) =>
		asset._tag === "SlotAssetDefinition" ||
		asset.name === `fastify-index-${config.orm}`,
	target: (asset, context) =>
		asset._tag === "SlotAssetDefinition"
			? moduleTarget(context.module)
			: ensuredModuleTarget("auth"),
	path: (asset, _rendered, context) =>
		asset._tag === "SlotAssetDefinition"
			? slotPath(moduleTarget(context.module), asset.slot)
			: "src/index.ts",
	after: ({ config, module }) => [
		surfaceDependencies(
			moduleTarget(module),
			"packageJson",
			betterAuthModuleDependencies(config),
		),
		...expoAuthClientContributions(config),
	],
});

export const betterAuthExpressAssets = defineAddonAssets({
	addon: "better-auth",
	assets: [
		sharedAsset("express-index-drizzle", {
			recipe: authRecipes["better-auth/packages/auth/src/index.drizzle.ts"],
			destination: inModule("src/express-index.drizzle.ts"),
		}),
		sharedAsset("express-index-prisma", {
			recipe: authRecipes["better-auth/packages/auth/src/index.prisma.ts"],
			destination: inModule("src/express-index.prisma.ts"),
		}),
		slotAsset("auth", {
			variants: { express: authRecipes["better-auth/routes/express/auth.ts"] },
		}),
	],
});

export const betterAuthExpressAdapters = deriveAssetAdapters({
	assets: betterAuthExpressAssets,
	requiredSlots: ["auth"],
	values: ({ config, framework }: AdapterContext<ResolvedForgeConfig>) =>
		betterAuthRecipeVars(config, framework),
	include: (asset, { config }) =>
		asset._tag === "SlotAssetDefinition" ||
		asset.name === `express-index-${config.orm}`,
	target: (asset, context) =>
		asset._tag === "SlotAssetDefinition"
			? moduleTarget(context.module)
			: ensuredModuleTarget("auth"),
	path: (asset, _rendered, context) =>
		asset._tag === "SlotAssetDefinition"
			? slotPath(moduleTarget(context.module), asset.slot)
			: "src/index.ts",
	after: ({ config, module }) => [
		surfaceDependencies(
			moduleTarget(module),
			"packageJson",
			betterAuthModuleDependencies(config),
		),
		...expoAuthClientContributions(config),
	],
});

export const betterAuthExpoAssets = defineAddonAssets({
	addon: "better-auth",
	assets: [
		sharedAsset("expo-client", {
			recipe: authRecipes["better-auth/expo/auth-client.ts"],
			destination: inSourceRoot("lib/auth-client.ts"),
		}),
	],
});

export function expoAuthClientContributions(config: ResolvedForgeConfig) {
	if (config.mobile !== "expo") return [];

	const slug = config.slug;
	const plugins = authPluginBindings(config, "expo");
	const markers = {
		SCHEME: expoScheme(slug),
		SLUG: slug,
		CLIENT_PLUGIN_IMPORTS: authPluginImports(plugins),
		CLIENT_PLUGINS: plugins.map(({ name }) => `    ${name}(),\n`).join(""),
	};

	const asset = betterAuthExpoAssets.assets[0];
	const rendered = renderAsset(betterAuthExpoAssets, asset, expoFramework, {
		source: templates,
		values: markers,
		slots: {},
	});

	const target = ensuredModuleTarget("mobile");
	return [
		leafTextFile(target, rendered.destination, rendered.content),
		surfaceDependencies(target, "packageJson", [
			{ ...catalogRef("betterAuth", config), type: "dependencies" },
			{ ...deps.betterAuthExpo, type: "dependencies" },
			...authPluginPackages(config, "expo").map(
				(dependency): Dependency => ({
					...dependency,
					type: "dependencies",
				}),
			),
			{ ...deps.expoSecureStore, type: "dependencies" },
		]),
	];
}
