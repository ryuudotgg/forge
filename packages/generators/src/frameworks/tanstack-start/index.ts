import { leafTextFile } from "@ryuugg/core";
import { selfHostedCorsContributions, viteCorsValues } from "../../client-cors";
import { deps } from "../../deps";
import { stringContent, templates } from "../../template";
import { webRootMarkers } from "../../ui/web";
import { tanstackScripts, tanstackShared } from "../tanstack";
import { frameworkRecipes } from "../templates";
import {
	defineViteWebFramework,
	nodeServerFiles,
	nodeServerStartScript,
	tailwindMarkers,
} from "../vite-web";

export const tanstackStart = defineViteWebFramework({
	...tanstackShared,
	id: "tanstack-start",
	name: "TanStack Start",
	slots: {
		layout: "src/routes/__root.tsx",
		page: "src/routes/index.tsx",
		api: "src/routes/api",
		trpc: "src/routes/api/trpc/$.ts",
		auth: "src/routes/api/auth/$.ts",
	},
	orpcSlot: "src/routes/api/orpc/$.ts",
	catalog: {
		description:
			"Forge's first-party TanStack Start host framework with managed app surfaces and slot-aware rendering.",
		keywords: ["app", "framework", "react", "start", "tanstack", "web"],
		summary: "Managed TanStack Start app host.",
	},
	templateCatalog: {
		description:
			"A production-ready TanStack Start base template that composes cleanly with Forge addons.",
		keywords: ["base", "start", "starter", "tanstack", "template", "web"],
		summary: "Base TanStack Start template.",
	},
	dependencies: [
		{ ref: deps.tanstackReactRouter, type: "dependencies" },
		{ ref: deps.tanstackReactStart, type: "dependencies" },
		{ ref: deps.srvx, type: "dependencies" },
		{ ref: deps.tanstackRouterCli, type: "devDependencies" },
		{ ref: deps.viteReact, type: "devDependencies" },
		{ ref: deps.dotenvCli, type: "dependencies" },
	],
	recipes: {
		providers: frameworkRecipes["tanstack-start/src/providers.tsx"],
		env: frameworkRecipes["tanstack-start/env.ts"],
	},
	layout: (app) =>
		templates.render(frameworkRecipes["tanstack-start/src/routes/__root.tsx"], {
			PROJECT_NAME: stringContent(app.config.name),
			...webRootMarkers(app.config)["tanstack-start"],
		}),
	page: () =>
		templates.render(
			frameworkRecipes["tanstack-start/src/routes/index.tsx"],
			{},
		),
	scripts: (app) => ({
		...tanstackScripts(app),
		start: nodeServerStartScript,
	}),
	frameworkConfig: (app) =>
		templates.render(frameworkRecipes["tanstack-start/vite.config.ts"], {
			...tailwindMarkers(app.config, "inline"),
			...viteCorsValues(app.config, app.instance),
		}),
	files: (app) => [
		...nodeServerFiles(app, frameworkRecipes["tanstack-start/server.mjs"]),
		leafTextFile(
			app.target,
			"src/router.tsx",
			templates.render(frameworkRecipes["tanstack-start/src/router.tsx"], {}),
		),
		leafTextFile(
			app.target,
			"src/routeTree.gen.ts",
			templates.render(
				frameworkRecipes["tanstack-start/src/routeTree.gen.ts"],
				{},
			),
			{ update: "write-once", generated: true },
		),
		...selfHostedCorsContributions(app.config, app.instance),
	],
});

export const tanstackStartFramework = tanstackStart.framework;

export default tanstackStart.template;
