import {
	defineAddon,
	ensuredModuleTarget,
	leafTextFile,
	projectTarget,
	surfaceDependencies,
	surfaceJson,
	surfaceScripts,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { catalogRef } from "../versions";
import { primaryWebAppName } from "../web-apps";
import { toolingRecipes } from "./templates";

const vitest = defineAddon<ResolvedForgeConfig, "vitest">({
	id: "vitest",
	name: "Vitest",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "vitest") && config.web !== undefined,
	contribute: ({ config }) => {
		if (config.web === undefined) return [];

		return [
			leafTextFile(
				ensuredModuleTarget(primaryWebAppName(config)),
				"vitest.config.ts",
				templates.render(toolingRecipes["vitest/vitest.config.ts"], {}),
			),
			surfaceDependencies(
				ensuredModuleTarget(primaryWebAppName(config)),
				"packageJson",
				[{ ...catalogRef("vitest"), type: "devDependencies" }],
			),
			surfaceScripts(
				ensuredModuleTarget(primaryWebAppName(config)),
				"packageJson",
				{
					test: "vitest run",
				},
			),
			surfaceScripts(projectTarget(), "rootPackageJson", {
				test: "turbo run test",
			}),
			surfaceJson(projectTarget(), "workspaceConfig", {
				tasks: { test: { dependsOn: ["^test"] } },
			}),
			leafTextFile(
				ensuredModuleTarget(primaryWebAppName(config)),
				"src/forge.test.ts",
				templates.render(toolingRecipes["vitest/src/forge.test.ts"], {}),
			),
		];
	},
});

export default catalogued(vitest, {
	description:
		"Vitest setup for fast, framework-agnostic tests in the generated web app.",
	keywords: ["test", "testing", "tooling", "vitest"],
	summary: "Test the generated web app with Vitest.",
});
