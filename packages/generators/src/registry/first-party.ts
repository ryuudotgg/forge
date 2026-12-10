import { defineRegistry, runtimeCommand } from "@ryuugg/core";
import orpc, { orpcMetadata } from "../api/orpc";
import {
	orpcNextjsAdapters,
	orpcNextjsRecipe,
	orpcRequestAdapters,
	orpcRequestRecipe,
	orpcStandaloneAdapters,
	orpcStandaloneRecipe,
	orpcWebRecipe,
} from "../api/orpc/recipe";
import trpc, { trpcMetadata } from "../api/trpc";
import {
	trpcAdapters,
	trpcExpoRecipe,
	trpcExpressAdapters,
	trpcExpressRecipe,
	trpcFastifyAdapters,
	trpcFastifyRecipe,
	trpcHonoAdapters,
	trpcHonoRecipe,
	trpcRecipe,
} from "../api/trpc/recipe";
import betterAuth, { betterAuthMetadata } from "../auth/better-auth";
import {
	betterAuthAdapters,
	betterAuthExpoRecipe,
	betterAuthExpressAdapters,
	betterAuthExpressRecipe,
	betterAuthFastifyAdapters,
	betterAuthFastifyRecipe,
	betterAuthHonoAdapters,
	betterAuthHonoRecipe,
	betterAuthRecipe,
} from "../auth/better-auth/recipe";
import {
	authenticationProviders,
	backends,
	type ForgeConfig,
	linters,
	mobileFrameworks,
	nativeStyleFrameworks,
	projectRuntimes,
	rpcProviders,
	styleFrameworks,
	webFrameworks,
} from "../config";
import email, { emailMetadata } from "../email";
import expoBaseTemplate, {
	expoBaseTemplateMetadata,
	expoFramework,
	expoFrameworkMetadata,
} from "../frameworks/expo";
import expressBaseTemplate, {
	expressBaseTemplateMetadata,
	expressFramework,
	expressFrameworkMetadata,
} from "../frameworks/express";
import fastifyBaseTemplate, {
	fastifyBaseTemplateMetadata,
	fastifyFramework,
	fastifyFrameworkMetadata,
} from "../frameworks/fastify";
import honoBaseTemplate, {
	honoBaseTemplateMetadata,
	honoFramework,
	honoFrameworkMetadata,
} from "../frameworks/hono";
import nextjsBaseTemplate, {
	nextjsBaseTemplateMetadata,
	nextjsFramework,
	nextjsFrameworkMetadata,
} from "../frameworks/nextjs";
import reactRouterBaseTemplate, {
	reactRouterBaseTemplateMetadata,
	reactRouterFramework,
	reactRouterFrameworkMetadata,
} from "../frameworks/react-router";
import tanstackRouterBaseTemplate, {
	tanstackRouterBaseTemplateMetadata,
	tanstackRouterFramework,
	tanstackRouterFrameworkMetadata,
} from "../frameworks/tanstack-router";
import tanstackStartBaseTemplate, {
	tanstackStartBaseTemplateMetadata,
	tanstackStartFramework,
	tanstackStartFrameworkMetadata,
} from "../frameworks/tanstack-start";
import biome, { biomeMetadata } from "../linters/biome";
import oxc, { oxcMetadata } from "../linters/oxc";
import drizzle, { drizzleMetadata } from "../orm/drizzle";
import prisma, { prismaMetadata } from "../orm/prisma";
import shared, { sharedMetadata } from "../shared";
import nativewind, { nativewindMetadata } from "../style/nativewind";
import tailwind, { tailwindMetadata } from "../style/tailwind";
import { readTemplate } from "../template";
import commitlint, { commitlintMetadata } from "../tooling/commitlint";
import githubCi, { githubCiMetadata } from "../tooling/github-ci";
import gitignore, { gitignoreMetadata } from "../tooling/gitignore";
import lefthook, { lefthookMetadata } from "../tooling/lefthook";
import typescript, { typescriptMetadata } from "../tooling/typescript";
import vitest, { vitestMetadata } from "../tooling/vitest";
import vscode, { vscodeMetadata } from "../tooling/vscode";
import ui, { uiMetadata } from "../ui";
import { uiAdapters, uiRecipe } from "../ui/recipe";
import worker, { workerMetadata } from "../worker";
import bun, { bunMetadata } from "../workspace/bun";
import pnpm, { pnpmMetadata } from "../workspace/pnpm";
import root, { rootMetadata } from "../workspace/root";
import yarn, { yarnMetadata } from "../workspace/yarn";
import {
	addonCatalogEntry,
	announcedCatalogEntry,
	type CatalogEntry,
	frameworkCatalogEntry,
	templateCatalogEntry,
} from "./types";

export const firstPartyRegistry = defineRegistry<ForgeConfig>({
	adapters: [
		...trpcAdapters,
		...trpcHonoAdapters,
		...trpcFastifyAdapters,
		...trpcExpressAdapters,
		...betterAuthAdapters,
		...betterAuthHonoAdapters,
		...betterAuthFastifyAdapters,
		...betterAuthExpressAdapters,
		...uiAdapters,
		...orpcNextjsAdapters,
		...orpcStandaloneAdapters,
		...orpcRequestAdapters,
	],
	frameworks: [
		expoFramework,
		expressFramework,
		fastifyFramework,
		honoFramework,
		nextjsFramework,
		reactRouterFramework,
		tanstackRouterFramework,
		tanstackStartFramework,
	],
	templates: [
		expoBaseTemplate,
		expressBaseTemplate,
		fastifyBaseTemplate,
		honoBaseTemplate,
		nextjsBaseTemplate,
		reactRouterBaseTemplate,
		tanstackRouterBaseTemplate,
		tanstackStartBaseTemplate,
	],
	addons: [
		root,
		pnpm,
		yarn,
		bun,
		typescript,
		biome,
		oxc,
		gitignore,
		commitlint,
		lefthook,
		vitest,
		vscode,
		githubCi,
		shared,
		email,
		ui,
		nativewind,
		tailwind,
		trpc,
		orpc,
		drizzle,
		prisma,
		betterAuth,
		worker,
	],
	recipes: [
		orpcNextjsRecipe,
		orpcStandaloneRecipe,
		orpcRequestRecipe,
		orpcWebRecipe,
		trpcRecipe,
		trpcExpoRecipe,
		trpcHonoRecipe,
		trpcFastifyRecipe,
		trpcExpressRecipe,
		betterAuthRecipe,
		betterAuthExpoRecipe,
		betterAuthHonoRecipe,
		betterAuthFastifyRecipe,
		betterAuthExpressRecipe,
		uiRecipe,
	],
	readTemplate,
});

export const firstPartyCatalog = [
	frameworkCatalogEntry(expoFramework, expoFrameworkMetadata),
	templateCatalogEntry(expoBaseTemplate, expoBaseTemplateMetadata),
	frameworkCatalogEntry(expressFramework, expressFrameworkMetadata),
	templateCatalogEntry(expressBaseTemplate, expressBaseTemplateMetadata),
	frameworkCatalogEntry(fastifyFramework, fastifyFrameworkMetadata),
	templateCatalogEntry(fastifyBaseTemplate, fastifyBaseTemplateMetadata),
	frameworkCatalogEntry(honoFramework, honoFrameworkMetadata),
	templateCatalogEntry(honoBaseTemplate, honoBaseTemplateMetadata),
	frameworkCatalogEntry(nextjsFramework, nextjsFrameworkMetadata),
	templateCatalogEntry(nextjsBaseTemplate, nextjsBaseTemplateMetadata),
	frameworkCatalogEntry(reactRouterFramework, reactRouterFrameworkMetadata),
	templateCatalogEntry(
		reactRouterBaseTemplate,
		reactRouterBaseTemplateMetadata,
	),
	frameworkCatalogEntry(
		tanstackRouterFramework,
		tanstackRouterFrameworkMetadata,
	),
	templateCatalogEntry(
		tanstackRouterBaseTemplate,
		tanstackRouterBaseTemplateMetadata,
	),
	frameworkCatalogEntry(tanstackStartFramework, tanstackStartFrameworkMetadata),
	templateCatalogEntry(
		tanstackStartBaseTemplate,
		tanstackStartBaseTemplateMetadata,
	),
	addonCatalogEntry(root, rootMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(pnpm, pnpmMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(yarn, yarnMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(bun, bunMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(
		typescript,
		typescriptMetadata,
		firstPartyRegistry.adapters,
	),
	addonCatalogEntry(biome, biomeMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(oxc, oxcMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(gitignore, gitignoreMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(
		commitlint,
		commitlintMetadata,
		firstPartyRegistry.adapters,
	),
	addonCatalogEntry(lefthook, lefthookMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(vitest, vitestMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(vscode, vscodeMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(githubCi, githubCiMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(shared, sharedMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(email, emailMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(ui, uiMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(
		nativewind,
		nativewindMetadata,
		firstPartyRegistry.adapters,
	),
	addonCatalogEntry(tailwind, tailwindMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(trpc, trpcMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(orpc, orpcMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(drizzle, drizzleMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(prisma, prismaMetadata, firstPartyRegistry.adapters),
	addonCatalogEntry(
		betterAuth,
		betterAuthMetadata,
		firstPartyRegistry.adapters,
	),
	addonCatalogEntry(worker, workerMetadata, firstPartyRegistry.adapters),
	...webFrameworks.ids
		.filter((id) => !webFrameworks.available(id))
		.map((id) =>
			announcedCatalogEntry("framework", id, webFrameworks.label(id)),
		),
	...backends.ids
		.filter((id) => !backends.available(id))
		.map((id) =>
			announcedCatalogEntry("framework", id, backends.label(id), "backend"),
		),
	...mobileFrameworks.ids
		.filter((id) => !mobileFrameworks.available(id))
		.map((id) =>
			announcedCatalogEntry(
				"framework",
				id,
				mobileFrameworks.label(id),
				"mobile",
			),
		),
	...authenticationProviders.ids
		.filter((id) => !authenticationProviders.available(id))
		.map((id) =>
			announcedCatalogEntry(
				"addon",
				id,
				authenticationProviders.label(id),
				"auth",
			),
		),
	...styleFrameworks.ids
		.filter((id) => !styleFrameworks.available(id))
		.map((id) =>
			announcedCatalogEntry("addon", id, styleFrameworks.label(id), "style"),
		),
	...nativeStyleFrameworks.ids
		.filter((id) => !nativeStyleFrameworks.available(id))
		.map((id) =>
			announcedCatalogEntry(
				"addon",
				id,
				nativeStyleFrameworks.label(id),
				"nativeStyle",
			),
		),
	...linters.ids
		.filter((id) => !linters.available(id))
		.map((id) =>
			announcedCatalogEntry("addon", id, linters.label(id), "linter"),
		),
	...rpcProviders.ids
		.filter((id) => !rpcProviders.available(id))
		.map((id) =>
			announcedCatalogEntry("addon", id, rpcProviders.label(id), "addon"),
		),
	...projectRuntimes.ids
		.filter((id) => !projectRuntimes.available(id))
		.map((id) =>
			announcedCatalogEntry(
				"addon",
				`${runtimeCommand(id)}-runtime`,
				`${projectRuntimes.label(id)} runtime`,
				"runtime",
			),
		),
] as const satisfies ReadonlyArray<CatalogEntry>;
