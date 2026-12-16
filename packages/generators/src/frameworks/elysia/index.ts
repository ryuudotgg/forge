import { deps } from "../../deps";
import { elysiaHost } from "../../registry/backend-support";
import {
	defineStandaloneBackend,
	registeredRoutes,
} from "../standalone-backend";
import { frameworkRecipes } from "../templates";

export const elysia = defineStandaloneBackend({
	...elysiaHost,
	dependencies: [deps.elysia, deps.elysiaNode, deps.srvx, deps.typebox],
	devDependencies: [],
	routes: registeredRoutes,
	recipes: {
		app: frameworkRecipes["elysia/src/app.ts"],
		index: frameworkRecipes["elysia/src/index.ts"],
		env: frameworkRecipes["elysia/env.ts"],
		tsdownConfig: frameworkRecipes["elysia/tsdown.config.ts"],
	},
});
