import { deps } from "../../deps";
import {
	defineStandaloneBackend,
	registeredRoutes,
	templatesIn,
} from "../standalone-backend";

export const express = defineStandaloneBackend({
	id: "express",
	name: "Express",
	dependencies: [deps.express, deps.expressCors],
	devDependencies: [deps.typesCors, deps.typesExpress],
	routes: registeredRoutes,
	rewritesCorsHeaders: true,
	templates: templatesIn("frameworks/express"),
});

export const expressFramework = express.framework;

export default express.template;
