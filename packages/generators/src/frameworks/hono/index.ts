import { deps } from "../../deps";
import { defineStandaloneBackend, templatesIn } from "../standalone-backend";

export const hono = defineStandaloneBackend({
	id: "hono",
	name: "Hono",
	dependencies: [deps.honoNodeServer, deps.hono],
	devDependencies: [],
	routes: {
		symbols: { auth: "authRoutes", orpc: "orpcRoutes", trpc: "trpcRoutes" },
		mount: (symbol) => `app.route("/", ${symbol});\n`,
	},
	rewritesCorsHeaders: false,
	templates: templatesIn("frameworks/hono"),
});

export const honoFramework = hono.framework;

export default hono.template;
