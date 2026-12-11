import { deps } from "../../deps";
import {
	defineStandaloneBackend,
	registeredRoutes,
} from "../standalone-backend";
import { frameworkRecipes } from "../templates";

export const fastify = defineStandaloneBackend({
	id: "fastify",
	name: "Fastify",
	dependencies: [deps.fastify, deps.fastifyCors],
	devDependencies: [],
	routes: registeredRoutes,
	allowedHeadersIndent: "  ",
	recipes: {
		app: frameworkRecipes["fastify/src/app.ts"],
		index: frameworkRecipes["fastify/src/index.ts"],
		env: frameworkRecipes["fastify/env.ts"],
		tsdownConfig: frameworkRecipes["fastify/tsdown.config.ts"],
	},
});

export const fastifyFramework = fastify.framework;

export default fastify.template;
