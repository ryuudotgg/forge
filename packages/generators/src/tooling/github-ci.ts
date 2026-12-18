import {
	adoptedCiScripts,
	defineAddon,
	githubCiPaths,
	leafTextFile,
	projectTarget,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { toolingFor } from "../linters/tooling";
import { pmRun } from "../pm";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { toolingRecipes } from "./templates";

export function adoptedCiFiles() {
	return {
		[githubCiPaths.workflow]: templates.render(
			toolingRecipes["github/ci.adopted.yml"],
			{
				SCRIPTS: JSON.stringify(adoptedCiScripts),
			},
		),
		[githubCiPaths.setup]: templates.render(
			toolingRecipes["github/setup-action.pnpm.yml"],
			{},
		),
	};
}

export function ciCommands(config: ResolvedForgeConfig) {
	const pm = config.pm;
	return {
		CHECK_STEP: toolingFor(config)
			? `      - name: Format & Lint\n        run: ${pmRun(pm, "check")}\n\n`
			: "",
		CHECK_WS_COMMAND: pmRun(pm, "check:ws"),
		TYPECHECK_COMMAND: pmRun(pm, "typecheck"),
		TEST_COMMAND: `${pm} run test`,
	};
}

const githubCi = defineAddon<ResolvedForgeConfig, "github-ci">({
	id: "github-ci",
	name: "GitHub CI",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "github-ci"),
	contribute: ({ config }) => {
		const slug = config.slug;
		const pm = config.pm;
		return [
			leafTextFile(
				projectTarget(),
				githubCiPaths.workflow,
				templates.render(toolingRecipes["github/ci.yml"], ciCommands(config)),
			),
			leafTextFile(
				projectTarget(),
				githubCiPaths.setup,
				templates.render(toolingRecipes[`github/setup-action.${pm}.yml`], {}),
			),
			leafTextFile(
				projectTarget(),
				"tooling/github/package.json",
				`${JSON.stringify({ name: `@${slug}/github`, private: true }, null, 2)}\n`,
			),
		];
	},
});

export default catalogued(githubCi, {
	description:
		"GitHub Actions CI workflow plus a reusable setup composite action.",
	keywords: ["ci", "github", "tooling"],
	summary: "Add GitHub Actions CI.",
});
