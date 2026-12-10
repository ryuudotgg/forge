import { leafTextFile } from "@ryuugg/core";
import {
	selfHostedCorsContributions,
	selfHostedCorsViteConfig,
} from "../../client-cors";
import { deps } from "../../deps";
import { interpolate } from "../../template";
import { tanstackScripts, tanstackShared } from "../tanstack";
import {
	defineViteWebFramework,
	nodeServerFiles,
	nodeServerStartScript,
	tailwindMarkers,
	type ViteApp,
} from "../vite-web";

function tanstackStartMarkers(app: ViteApp) {
	return { ...app.vars, ...tailwindMarkers(app.config, "inline") };
}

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
	surfaceMarkers: tanstackStartMarkers,
	scripts: (app) => ({
		...tanstackScripts(app),
		start: nodeServerStartScript,
	}),
	frameworkConfig: (app, template) =>
		selfHostedCorsViteConfig(
			app.config,
			app.instance,
			interpolate(template, tanstackStartMarkers(app)),
		),
	files: (app) => [
		...nodeServerFiles(app),
		leafTextFile(app.target, "src/router.tsx", app.read("src/router.tsx")),
		leafTextFile(
			app.target,
			"src/routeTree.gen.ts",
			app.read("src/routeTree.gen.ts"),
			{ update: "write-once", generated: true },
		),
		...selfHostedCorsContributions(app.config, app.instance),
	],
});

export const tanstackStartFramework = tanstackStart.framework;

export default tanstackStart.template;
