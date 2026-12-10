import {
	defineAddon,
	leafTextFile,
	projectTarget,
	surfaceLines,
} from "@ryuugg/core";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";

const yarn = defineAddon<ResolvedForgeConfig, "yarn">({
	id: "yarn",
	name: "Yarn Workspace",
	version: "0.1.0",
	category: "packageManager",
	exclusive: true,
	targetMode: "single",
	when: (config) => config.packageManager === "Yarn",
	contribute: () => [
		leafTextFile(projectTarget(), ".yarnrc.yml", "nodeLinker: node-modules\n"),
		surfaceLines(
			projectTarget(),
			"gitignore",
			[
				".pnp.*",
				".yarn/*",
				"!.yarn/patches",
				"!.yarn/plugins",
				"!.yarn/releases",
				"!.yarn/sdks",
				"!.yarn/versions",
			],
			{ section: "Yarn" },
		),
	],
});

export default catalogued(yarn, {
	description:
		"Configures Yarn workspace behavior with the node-modules linker for managed Forge projects.",
	keywords: ["package manager", "workspace", "yarn"],
	summary: "Set up Yarn workspace support.",
});
