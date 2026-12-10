import type { AdapterContext, Contribution } from "@ryuugg/core";
import {
	defineTemplateRecipe,
	ensuredModuleTarget,
	ensurePackageModule,
	inModule,
	leafTextFile,
	marker,
	moduleTarget,
	sharedAsset,
	surfaceDependencies,
	surfaceJson,
} from "@ryuugg/core";
import { deps } from "../deps";
import { nextjsFramework } from "../frameworks/nextjs";
import { reactRouterFramework } from "../frameworks/react-router";
import { tanstackRouterFramework } from "../frameworks/tanstack-router";
import { tanstackStartFramework } from "../frameworks/tanstack-start";
import { deriveRecipeAdapters } from "../registry/recipe-adapters";
import type { ResolvedForgeConfig } from "../resolved-config";
import { readTemplate } from "../template";
import { renderUiTemplate, uiComponentsJson, uiStyle } from "./shared";

export const uiRecipe = defineTemplateRecipe({
	addon: "ui",
	markers: {
		SHADCN_STYLE: marker.required,
		SLUG: marker.required,
		RSC: marker.required,
	},
	assets: [
		sharedAsset("components", {
			template: "ui/web/components.json",
			destination: inModule("components.json"),
		}),
	],
});

export const uiAdapters = deriveRecipeAdapters({
	recipe: uiRecipe,
	frameworks: [
		nextjsFramework,
		reactRouterFramework,
		tanstackRouterFramework,
		tanstackStartFramework,
	],
	readTemplate,
	markers: ({ config, framework }: AdapterContext<ResolvedForgeConfig>) => ({
		SHADCN_STYLE: uiStyle(config),
		SLUG: config.slug,
		RSC: framework.id === "nextjs" ? "true" : "false",
	}),
	target: (_asset, context) => moduleTarget(context.module),
	before: (context) => {
		const isNextjs = context.framework.id === "nextjs";
		const target = moduleTarget(context.module);
		const contributions: Array<Contribution> = [
			surfaceDependencies(target, "packageJson", [
				{ ...deps.tailwindcss, type: "devDependencies" },
				{
					...(isNextjs ? deps.tailwindPostcss : deps.tailwindVite),
					type: "devDependencies",
				},
			]),
		];

		if (isNextjs)
			contributions.push(
				ensurePackageModule("ui", "packages/ui", {
					packageType: "library",
					template: { id: "ui", version: 1 },
					capabilities: ["react", "ui", "tailwind"],
					slots: {
						globalsCss: "src/styles/globals.css",
						utils: "src/lib/utils.ts",
						postcssConfig: "postcss.config.mjs",
					},
				}),
				surfaceJson(
					ensuredModuleTarget("ui"),
					"packageJson",
					{ exports: { "./postcss.config": "./postcss.config.mjs" } },
					{ priority: 1 },
				),
				surfaceDependencies(ensuredModuleTarget("ui"), "packageJson", [
					{ ...deps.tailwindPostcss, type: "devDependencies" },
				]),
			);

		if (isNextjs)
			contributions.push(
				leafTextFile(
					ensuredModuleTarget("ui"),
					"postcss.config.mjs",
					renderUiTemplate(context.config, "packages/ui/postcss.config.mjs"),
				),
			);

		contributions.push(
			leafTextFile(
				ensuredModuleTarget("ui"),
				"components.json",
				`${JSON.stringify(uiComponentsJson(context.config), null, 2)}\n`,
			),
		);

		return contributions;
	},
	after: (context) =>
		context.framework.id === "nextjs"
			? [
					leafTextFile(
						moduleTarget(context.module),
						"postcss.config.mjs",
						`export { default } from "@${context.config.slug}/ui/postcss.config";\n`,
					),
				]
			: [],
});
