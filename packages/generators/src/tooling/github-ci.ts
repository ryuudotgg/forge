import { defineAddon, leafTextFile, projectTarget } from "@ryuugg/core";
import { hasAddon } from "../config";
import { toolingFor } from "../linters/tooling";
import { pmRun } from "../pm";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { interpolate, readTemplate } from "../template";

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
				".github/workflows/ci.yml",
				interpolate(readTemplate("tooling/github/ci.yml"), {
					CHECK_STEP: toolingFor(config)
						? `      - name: Format & Lint\n        run: ${pmRun(pm, "check")}\n\n`
						: "",
					CHECK_WS_COMMAND: pmRun(pm, "check:ws"),
					TYPECHECK_COMMAND: pmRun(pm, "typecheck"),
				}),
			),
			leafTextFile(
				projectTarget(),
				"tooling/github/setup/action.yml",
				readTemplate(`tooling/github/setup-action.${pm}.yml`),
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
