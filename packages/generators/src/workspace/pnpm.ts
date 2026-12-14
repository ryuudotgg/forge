import { catalogFile, defineAddon } from "@ryuugg/core";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { approvedBuilds } from "../versions";
import { packageOverrides } from "./overrides";
import { readPnpmCatalog, renderPnpmWorkspace } from "./pnpm-workspace-file";

const pnpm = defineAddon<ResolvedForgeConfig, "pnpm">({
	id: "pnpm",
	name: "pnpm Workspace",
	version: "0.1.0",
	category: "packageManager",
	exclusive: true,
	targetMode: "single",
	when: (config) =>
		config.packageManager === "pnpm" || config.packageManager === undefined,
	contribute: ({ config }) => [
		catalogFile("pnpm-workspace.yaml", {
			read: readPnpmCatalog,
			render: ({ catalog, referenced }) =>
				renderPnpmWorkspace({
					packages: ["apps/*", "packages/*", "tooling/*"],
					catalog,
					allowBuilds: approvedBuilds(referenced),
					overrides: packageOverrides(config),
					offlineScripts: hasAddon(config, "production-check"),
				}),
		}),
	],
});

export default catalogued(pnpm, {
	description:
		"Configures pnpm workspace behavior and workspace package manager metadata.",
	keywords: ["package manager", "pnpm", "workspace"],
	summary: "Set up pnpm workspace support.",
});
