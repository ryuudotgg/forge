import {
	defineAddon,
	leafTextFile,
	projectTarget,
	surfaceDependencies,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { deps } from "../deps";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { toolingRecipes } from "./templates";

const commitlint = defineAddon<ResolvedForgeConfig, "commitlint">({
	id: "commitlint",
	name: "commitlint",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "commitlint"),
	contribute: () => [
		leafTextFile(
			projectTarget(),
			"commitlint.config.ts",
			templates.render(toolingRecipes["commitlint/commitlint.config.ts"], {}),
		),
		surfaceDependencies(projectTarget(), "rootPackageJson", [
			{ ...deps.commitlintCli, type: "devDependencies" },
			{ ...deps.commitlintConfigConventional, type: "devDependencies" },
			{ ...deps.commitlintTypes, type: "devDependencies" },
		]),
	],
});

export default catalogued(commitlint, {
	description:
		"Conventional commits enforcement via commitlint with config-conventional rules.",
	keywords: ["commitlint", "conventional", "tooling"],
	summary: "Enforce conventional commits.",
});
