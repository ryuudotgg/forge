import { leafTextFile } from "@ryuugg/core";
import { apiHostFramework } from "../../api-host";
import { reactRouterInvitationRoute } from "../../auth/better-auth/invitation-page";
import { selfHostedCorsContributions, viteCorsValues } from "../../client-cors";
import type { RpcProvider } from "../../config";
import { deps } from "../../deps";
import { installHook, pmRun } from "../../pm";
import { stringContent, templates } from "../../template";
import { webRootMarkers } from "../../ui/web";
import { frameworkRecipes } from "../templates";
import {
	defineViteWebFramework,
	nodeServerFiles,
	nodeServerStartScript,
	tailwindMarkers,
	type ViteApp,
} from "../vite-web";

const reactRouterRpcRoutes: { readonly [Id in RpcProvider]: string } = {
	trpc: '  route("api/trpc/*", "routes/api.trpc.$.ts"),\n',
	orpc: '  route("api/orpc/*", "routes/api.orpc.$.ts"),\n',
};

function routes(app: ViteApp) {
	const { instance, renderConfig } = app;
	const usesAuth = renderConfig.authentication === "better-auth";
	const servesApiRoutes =
		instance.primary && apiHostFramework(renderConfig) === "react-router";

	const authPageRoutes = instance.primary
		? `${usesAuth ? '  route("sign-in", "routes/sign-in.tsx"),\n' : ""}${reactRouterInvitationRoute(renderConfig)}`
		: "";

	const extraRoutes = [
		servesApiRoutes && renderConfig.rpc !== undefined
			? reactRouterRpcRoutes[renderConfig.rpc]
			: "",
		servesApiRoutes && usesAuth
			? '  route("api/auth/*", "routes/api.auth.$.ts"),\n'
			: "",
		authPageRoutes,
	].join("");

	return templates.render(frameworkRecipes["react-router/app/routes.ts"], {
		ROUTE_IMPORT: extraRoutes === "" ? "" : ", route",
		ROUTES:
			extraRoutes === ""
				? 'index("routes/home.tsx")'
				: `\n  index("routes/home.tsx"),\n${extraRoutes}`,
	});
}

export const reactRouter = defineViteWebFramework({
	id: "react-router",
	name: "React Router",
	configFile: "react-router.config.ts",
	buildOutputs: ["build/**"],
	ignoreDirs: [".react-router/"],
	sourceRoot: "app",
	compilerOptions: {
		declaration: false,
		declarationMap: false,
		jsx: "react-jsx",
		lib: ["DOM", "DOM.Iterable", "ES2022"],
		module: "ES2022",
		moduleResolution: "Bundler",
		noEmit: true,
		target: "ES2022",
		types: ["node", "vite/client"],
	},
	slots: {
		layout: "app/root.tsx",
		page: "app/routes/home.tsx",
		api: "app/routes/api",
		trpc: "app/routes/api.trpc.$.ts",
		auth: "app/routes/api.auth.$.ts",
	},
	orpcSlot: "app/routes/api.orpc.$.ts",
	catalog: {
		description:
			"Forge's first-party React Router host framework with managed app surfaces and slot-aware rendering.",
		keywords: ["app", "framework", "react", "router", "web"],
		summary: "Managed React Router app host.",
	},
	templateCatalog: {
		description:
			"A production-ready React Router base template that composes cleanly with Forge addons.",
		keywords: ["base", "react", "router", "starter", "template", "web"],
		summary: "Base React Router template.",
	},
	tsconfig: {
		compilerOptions: { rootDirs: [".", "./.react-router/types"] },
		include: [
			"**/*",
			"**/.server/**/*",
			"**/.client/**/*",
			".react-router/types/**/*",
		],
	},
	dependencies: [
		{ ref: deps.reactRouter, type: "dependencies" },
		{ ref: deps.reactRouterNode, type: "dependencies" },
		{ ref: deps.srvx, type: "dependencies" },
		{ ref: deps.isbot, type: "dependencies" },
		{ ref: deps.reactRouterDev, type: "devDependencies" },
		{ ref: deps.dotenvCli, type: "dependencies" },
	],
	recipes: {
		providers: frameworkRecipes["react-router/app/providers.tsx"],
		env: frameworkRecipes["react-router/env.ts"],
	},
	layout: (app) =>
		templates.render(
			frameworkRecipes["react-router/app/root.tsx"],
			webRootMarkers(app.config)["react-router"],
		),
	page: (app) =>
		templates.render(frameworkRecipes["react-router/app/routes/home.tsx"], {
			PROJECT_NAME: stringContent(app.config.name),
		}),
	scripts: ({ config, instance }) => ({
		build: pmRun(config.pm, "with-env", "react-router build"),
		dev: pmRun(
			config.pm,
			"with-env",
			instance.primary
				? "react-router dev"
				: `react-router dev --port ${instance.port} --strictPort`,
		),
		postinstall: installHook("@react-router/dev", pmRun(config.pm, "typegen")),
		pretypecheck: pmRun(config.pm, "with-env", "react-router typegen"),
		start: nodeServerStartScript,
		typecheck: "tsc --noEmit",
		typegen: pmRun(config.pm, "with-env", "react-router typegen"),
		"with-env": "dotenv -e ../../.env --",
	}),
	frameworkConfig: () =>
		templates.render(
			frameworkRecipes["react-router/react-router.config.ts"],
			{},
		),
	files: (app) => [
		...nodeServerFiles(app, frameworkRecipes["react-router/server.mjs"]),
		leafTextFile(app.target, "app/routes.ts", routes(app)),
		leafTextFile(
			app.target,
			"vite.config.ts",
			templates.render(frameworkRecipes["react-router/vite.config.ts"], {
				...tailwindMarkers(app.config, "inline"),
				...viteCorsValues(app.config, app.instance),
			}),
		),
		...selfHostedCorsContributions(app.config, app.instance),
	],
});

export const reactRouterFramework = reactRouter.framework;

export default reactRouter.template;
