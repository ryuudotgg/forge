import { catalogFile, defineAddon } from "@ryuugg/core";
import type { ForgeConfig } from "../config";
import type { FirstPartyAddonMetadata } from "../registry/types";
import { approvedBuilds } from "../versions";
import { packageOverrides } from "./overrides";
import { readPnpmCatalog, renderPnpmWorkspace } from "./pnpm-workspace-file";

const pnpm = defineAddon<ForgeConfig, "pnpm">({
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
				}),
		}),
	],
});

export const pnpmMetadata = {
	description:
		"Configures pnpm workspace behavior and workspace package manager metadata.",
	experimental: false,
	hidden: false,
	id: "pnpm",
	keywords: ["package manager", "pnpm", "workspace"],
	kind: "addon",
	name: "pnpm Workspace",
	summary: "Set up pnpm workspace support.",
} as const satisfies FirstPartyAddonMetadata;

export default pnpm;
