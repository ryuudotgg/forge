import { deps } from "../../deps";
import {
	defineStandaloneBackend,
	registeredRoutes,
	templatesIn,
} from "../standalone-backend";

export const fastify = defineStandaloneBackend({
	id: "fastify",
	name: "Fastify",
	dependencies: [deps.fastify, deps.fastifyCors],
	devDependencies: [],
	routes: registeredRoutes,
	rewritesCorsHeaders: true,
	templates: templatesIn("frameworks/fastify"),
});

export const fastifyFramework = fastify.framework;

export default fastify.template;
