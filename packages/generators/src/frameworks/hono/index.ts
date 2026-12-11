import { deps } from "../../deps";
import { defineStandaloneBackend } from "../standalone-backend";
import { frameworkRecipes } from "../templates";

export const hono = defineStandaloneBackend({
	id: "hono",
	name: "Hono",
	dependencies: [deps.honoNodeServer, deps.hono],
	devDependencies: [],
	routes: {
		symbols: { auth: "authRoutes", orpc: "orpcRoutes", trpc: "trpcRoutes" },
		mount: (symbol) => `app.route("/", ${symbol});\n`,
	},
	recipes: {
		app: frameworkRecipes["hono/src/app.ts"],
		index: frameworkRecipes["hono/src/index.ts"],
		env: frameworkRecipes["hono/env.ts"],
		tsdownConfig: frameworkRecipes["hono/tsdown.config.ts"],
	},
});

export const honoFramework = hono.framework;

export default hono.template;
