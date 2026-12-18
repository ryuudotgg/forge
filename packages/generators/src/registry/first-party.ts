import {
	type DefinitionRegistry,
	defineRegistry,
	runtimeCommand,
	type TemplateSource,
} from "@ryuugg/core";
import orpc from "../api/orpc";
import {
	orpcExpoAssets,
	orpcNextjsAdapters,
	orpcNextjsAssets,
	orpcRequestAdapters,
	orpcRequestAssets,
	orpcStandaloneAdapters,
	orpcStandaloneAssets,
	orpcWebAssets,
} from "../api/orpc/recipe";
import trpc from "../api/trpc";
import {
	trpcAdapters,
	trpcAssets,
	trpcExpoAssets,
	trpcExpressAdapters,
	trpcExpressAssets,
	trpcFastifyAdapters,
	trpcFastifyAssets,
	trpcFetchAdapters,
	trpcFetchAssets,
} from "../api/trpc/recipe";
import betterAuth from "../auth/better-auth";
import {
	betterAuthAdapters,
	betterAuthAssets,
	betterAuthExpoAssets,
	betterAuthExpressAdapters,
	betterAuthExpressAssets,
	betterAuthFastifyAdapters,
	betterAuthFastifyAssets,
	betterAuthFetchAdapters,
	betterAuthFetchAssets,
} from "../auth/better-auth/recipe";
import workos from "../auth/workos";
import {
	announcedBackends,
	authenticationProviders,
	type ForgeConfig,
	linters,
	mobileFrameworks,
	nativeStyleFrameworks,
	projectRuntimes,
	rpcProviders,
	styleFrameworks,
	webFrameworks,
} from "../config";
import email from "../email";
import expoBaseTemplate, { expoFramework } from "../frameworks/expo";
import nextjsBaseTemplate, { nextjsFramework } from "../frameworks/nextjs";
import reactRouterBaseTemplate, {
	reactRouterFramework,
} from "../frameworks/react-router";
import tanstackRouterBaseTemplate, {
	tanstackRouterFramework,
} from "../frameworks/tanstack-router";
import tanstackStartBaseTemplate, {
	tanstackStartFramework,
} from "../frameworks/tanstack-start";
import biome from "../linters/biome";
import oxc from "../linters/oxc";
import drizzle from "../orm/drizzle";
import prisma from "../orm/prisma";
import type { ResolvedForgeConfig } from "../resolved-config";
import { resolveForgeConfig } from "../resolved-config";
import shared from "../shared";
import nativewind from "../style/nativewind";
import tailwind from "../style/tailwind";
import { templates } from "../template";
import cloudflareApi from "../tooling/cloudflare-api";
import commitlint from "../tooling/commitlint";
import dockerApi from "../tooling/docker-api";
import expoEas from "../tooling/expo-eas";
import flyApi from "../tooling/fly-api";
import githubCi from "../tooling/github-ci";
import githubDeploy from "../tooling/github-deploy";
import githubUpdates from "../tooling/github-updates";
import gitignore from "../tooling/gitignore";
import lefthook from "../tooling/lefthook";
import localServices from "../tooling/local-services";
import productionCheck from "../tooling/production-check";
import railwayApi from "../tooling/railway-api";
import redisCache from "../tooling/redis-cache";
import typescript from "../tooling/typescript";
import vercelWeb from "../tooling/vercel-web";
import vitest from "../tooling/vitest";
import vscode from "../tooling/vscode";
import ui from "../ui";
import { uiAdapters, uiAssets } from "../ui/recipe";
import worker from "../worker";
import bun from "../workspace/bun";
import pnpm from "../workspace/pnpm";
import root from "../workspace/root";
import yarn from "../workspace/yarn";
import {
	type BackendRow,
	backendChoices,
	backendRows,
	standaloneBackendsOf,
} from "./backends";
import { firstPartyRecipes } from "./templates";
import {
	addonCatalogEntry,
	announcedCatalogEntry,
	type CatalogEntry,
	type FrameworkCell,
	frameworkCatalogEntry,
	type LoadedDefinitionRegistry,
	templateCatalogEntry,
} from "./types";

const frameworkCells: ReadonlyArray<FrameworkCell> = [
	{ framework: expoFramework, template: expoBaseTemplate },
	{ framework: nextjsFramework, template: nextjsBaseTemplate },
	{ framework: reactRouterFramework, template: reactRouterBaseTemplate },
	{ framework: tanstackRouterFramework, template: tanstackRouterBaseTemplate },
	{ framework: tanstackStartFramework, template: tanstackStartBaseTemplate },
];

const addons = [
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
	githubDeploy,
	githubUpdates,
	cloudflareApi,
	dockerApi,
	expoEas,
	flyApi,
	localServices,
	productionCheck,
	railwayApi,
	redisCache,
	vercelWeb,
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
	workos,
	worker,
];

export interface ForgeRegistry extends LoadedDefinitionRegistry {
	readonly backends: ReturnType<typeof backendChoices>;
}

export function forgeRegistry(
	rows: ReadonlyArray<BackendRow>,
	verifiedTemplates: TemplateSource = templates,
): ForgeRegistry {
	const standaloneBackends = standaloneBackendsOf(rows);
	const cells = [...frameworkCells, ...standaloneBackends].sort(
		(left, right) => (left.framework.id < right.framework.id ? -1 : 1),
	);

	const registry: DefinitionRegistry<ResolvedForgeConfig, ForgeConfig> = {
		...defineRegistry<ResolvedForgeConfig>({
			adapters: [
				...trpcAdapters,
				...trpcFetchAdapters,
				...trpcFastifyAdapters,
				...trpcExpressAdapters,
				...betterAuthAdapters,
				...betterAuthFetchAdapters,
				...betterAuthFastifyAdapters,
				...betterAuthExpressAdapters,
				...uiAdapters,
				...orpcNextjsAdapters,
				...orpcStandaloneAdapters,
				...orpcRequestAdapters,
			],
			frameworks: cells.map((cell) => cell.framework),
			templates: cells.map((cell) => cell.template),
			addons,
			assets: [
				orpcNextjsAssets,
				orpcStandaloneAssets,
				orpcRequestAssets,
				orpcWebAssets,
				orpcExpoAssets,
				trpcAssets,
				trpcExpoAssets,
				trpcFetchAssets,
				trpcFastifyAssets,
				trpcExpressAssets,
				betterAuthAssets,
				betterAuthExpoAssets,
				betterAuthFetchAssets,
				betterAuthFastifyAssets,
				betterAuthExpressAssets,
				uiAssets,
			],
			recipes: firstPartyRecipes,
			templateSource: verifiedTemplates,
		}),
		resolveConfig: resolveForgeConfig,
	};

	const catalog: ReadonlyArray<CatalogEntry> = [
		...cells.flatMap((cell) => [
			frameworkCatalogEntry(cell.framework),
			templateCatalogEntry(cell.template),
		]),
		...addons.map((addon) => addonCatalogEntry(addon, registry.adapters)),
		...webFrameworks.ids
			.filter((id) => !webFrameworks.available(id))
			.map((id) =>
				announcedCatalogEntry("framework", id, webFrameworks.label(id)),
			),
		...rows.flatMap((row) =>
			row._tag === "Announced"
				? [
						announcedCatalogEntry(
							"framework",
							row.id,
							announcedBackends[row.id],
							"backend",
						),
					]
				: [],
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
	];

	return { backends: backendChoices(rows), catalog, registry };
}

export const firstParty = forgeRegistry(backendRows);

export const firstPartyRegistry = firstParty.registry;

export const firstPartyCatalog = firstParty.catalog;

export const backends = firstParty.backends;
