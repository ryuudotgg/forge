import {
	defineAddon,
	ensuredModuleTarget,
	ensurePackageModule,
	leafTextFile,
	surfaceDependencies,
	surfaceJson,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { deps } from "../deps";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { typesNodeRef } from "../versions";
import { sharedRecipes } from "./templates";

const shared = defineAddon<ResolvedForgeConfig, "shared">({
	id: "shared",
	name: "Shared Package",
	version: "0.1.0",
	category: "workspace",
	exclusive: true,
	dependencies: [{ id: "typescript", type: "addon" }],
	targetMode: "single",
	when: (config) => hasAddon(config, "shared"),
	contribute: ({ commandVersions, config }) => {
		const slug = config.slug;

		const sharedPackageJson = {
			name: `@${slug}/shared`,
			private: true,
			type: "module",
			exports: {
				".": "./src/index.ts",
				"./*": "./src/*.ts",
			},
			scripts: {
				typecheck: "tsc --noEmit",
			},
		};

		const sharedTsconfig = {
			extends: `@${slug}/tsconfig/base.json`,
			include: ["."],
			exclude: ["node_modules", "dist"],
		};

		return [
			ensurePackageModule("shared", "packages/shared", {
				packageType: "library",
				template: { id: "shared", version: 1 },
				capabilities: ["shared"],
				slots: {},
			}),
			surfaceJson(
				ensuredModuleTarget("shared"),
				"packageJson",
				sharedPackageJson,
			),
			surfaceJson(ensuredModuleTarget("shared"), "tsconfig", sharedTsconfig),
			surfaceDependencies(ensuredModuleTarget("shared"), "packageJson", [
				{ ...deps.nanoid, type: "dependencies" },
				{
					name: `@${slug}/tsconfig`,
					version: "workspace:*",
					type: "devDependencies",
				},
				{ ...typesNodeRef(commandVersions), type: "devDependencies" },
				{ ...deps.typescript, type: "devDependencies" },
			]),
			leafTextFile(
				ensuredModuleTarget("shared"),
				"src/index.ts",
				templates.render(sharedRecipes["packages/shared/src/index.ts"], {}),
			),
			leafTextFile(
				ensuredModuleTarget("shared"),
				"src/id.ts",
				templates.render(sharedRecipes["packages/shared/src/id.ts"], {}),
			),
			leafTextFile(
				ensuredModuleTarget("shared"),
				"src/types.ts",
				templates.render(sharedRecipes["packages/shared/src/types.ts"], {}),
			),
		];
	},
});

export default catalogued(shared, {
	description:
		"Creates a shared workspace package for utilities used across apps and packages.",
	keywords: ["shared", "utilities", "workspace"],
	summary: "Create a shared utilities package.",
});
