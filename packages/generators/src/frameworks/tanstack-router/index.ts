import { leafTextFile } from "@ryuugg/core";
import { deps } from "../../deps";
import { interpolate } from "../../template";
import { tanstackScripts, tanstackShared } from "../tanstack";
import {
	defineViteWebFramework,
	tailwindMarkers,
	type ViteApp,
} from "../vite-web";

function tanstackRouterMarkers(app: ViteApp) {
	return { ...app.vars, ...tailwindMarkers(app.config, "line") };
}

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
	surfaceMarkers: tanstackRouterMarkers,
	scripts: tanstackScripts,
	frameworkConfig: (app, template) =>
		interpolate(template, tanstackRouterMarkers(app)),
	files: (app) => [
		leafTextFile(
			app.target,
			"index.html",
			interpolate(app.read("index.html"), tanstackRouterMarkers(app)),
		),
		leafTextFile(app.target, "src/main.tsx", app.read("src/main.tsx")),
		leafTextFile(app.target, "src/router.tsx", app.read("src/router.tsx")),
		leafTextFile(
			app.target,
			"src/routeTree.gen.ts",
			app.read("src/routeTree.gen.ts"),
			{ update: "write-once", generated: true },
		),
	],
});

export const tanstackRouterFramework = tanstackRouter.framework;

export default tanstackRouter.template;
