import { deps } from "../../deps";
import {
	defineStandaloneBackend,
	registeredRoutes,
} from "../standalone-backend";
import { frameworkRecipes } from "../templates";

export const express = defineStandaloneBackend({
	id: "express",
	name: "Express",
	dependencies: [deps.express, deps.expressCors],
	devDependencies: [deps.typesCors, deps.typesExpress],
	routes: registeredRoutes,
	allowedHeadersIndent: "    ",
	recipes: {
		app: frameworkRecipes["express/src/app.ts"],
		index: frameworkRecipes["express/src/index.ts"],
		env: frameworkRecipes["express/env.ts"],
		tsdownConfig: frameworkRecipes["express/tsdown.config.ts"],
	},
});

export const expressFramework = express.framework;

export default express.template;
