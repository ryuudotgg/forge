import { leafTextFile } from "@ryuugg/core";
import { deps } from "../../deps";
import { markupText, templates } from "../../template";
import { webRootMarkers } from "../../ui/web";
import { tanstackScripts, tanstackShared } from "../tanstack";
import { frameworkRecipes } from "../templates";
import { defineViteWebFramework, tailwindMarkers } from "../vite-web";

export const tanstackRouter = defineViteWebFramework({
	...tanstackShared,
	id: "tanstack-router",
	name: "TanStack Router",
	slots: { layout: "src/routes/__root.tsx", page: "src/routes/index.tsx" },
	catalog: {
		description:
			"Forge's first-party TanStack Router host framework for client-only single-page apps with managed app surfaces and slot-aware rendering.",
		keywords: ["app", "framework", "react", "router", "spa", "tanstack", "web"],
		summary: "Managed TanStack Router single-page app host.",
	},
	templateCatalog: {
		description:
			"A production-ready TanStack Router single-page app base template that composes cleanly with Forge addons.",
		keywords: [
			"base",
			"router",
			"spa",
			"starter",
			"tanstack",
			"template",
			"web",
		],
		summary: "Base TanStack Router template.",
	},
	dependencies: [
		{ ref: deps.tanstackReactRouter, type: "dependencies" },
		{ ref: deps.tanstackRouterCli, type: "devDependencies" },
		{ ref: deps.tanstackRouterPlugin, type: "devDependencies" },
		{ ref: deps.viteReact, type: "devDependencies" },
		{ ref: deps.dotenvCli, type: "devDependencies" },
	],
	recipes: {
		providers: frameworkRecipes["tanstack-router/src/providers.tsx"],
		env: frameworkRecipes["tanstack-router/env.ts"],
	},
	layout: (app) =>
		templates.render(
			frameworkRecipes["tanstack-router/src/routes/__root.tsx"],
			webRootMarkers(app.config)["tanstack-router"],
		),
	page: () =>
		templates.render(
			frameworkRecipes["tanstack-router/src/routes/index.tsx"],
			{},
		),
	scripts: tanstackScripts,
	frameworkConfig: (app) =>
		templates.render(
			frameworkRecipes["tanstack-router/vite.config.ts"],
			tailwindMarkers(app.config, "line"),
		),
	files: (app) => [
		leafTextFile(
			app.target,
			"index.html",
			templates.render(frameworkRecipes["tanstack-router/index.html"], {
				PROJECT_NAME: markupText(app.config.name),
			}),
		),
		leafTextFile(
			app.target,
			"src/main.tsx",
			templates.render(frameworkRecipes["tanstack-router/src/main.tsx"], {}),
		),
		leafTextFile(
			app.target,
			"src/router.tsx",
			templates.render(frameworkRecipes["tanstack-router/src/router.tsx"], {}),
		),
		leafTextFile(
			app.target,
			"src/routeTree.gen.ts",
			templates.render(
				frameworkRecipes["tanstack-router/src/routeTree.gen.ts"],
				{},
			),
			{ update: "write-once", generated: true },
		),
	],
});

export const tanstackRouterFramework = tanstackRouter.framework;

export default tanstackRouter.template;
