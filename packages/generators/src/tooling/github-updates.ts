import { defineAddon, leafTextFile, projectTarget } from "@ryuugg/core";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { forgeUpdateWorkflow } from "./templates";

const githubUpdates = defineAddon<ResolvedForgeConfig, "github-updates">({
	id: "github-updates",
	name: "GitHub Updates",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "github-updates"),
	contribute: () => [
		leafTextFile(
			projectTarget(),
			".github/workflows/forge-update.yml",
			forgeUpdateWorkflow(),
		),
	],
});

export default catalogued(githubUpdates, {
	description:
		"GitHub Actions checks for Forge updates weekly. It opens a pull request for verified changes or an issue when you need to update locally. Enable Issues and allow Actions to create pull requests.",
	keywords: ["github", "tooling", "updates"],
	summary: "Open weekly Forge update pull requests.",
});
