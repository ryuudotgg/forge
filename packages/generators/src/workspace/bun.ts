import { defineAddon, workspaceJson } from "@ryuugg/core";
import type { ForgeConfig } from "../config";
import type { FirstPartyAddonMetadata } from "../registry/types";
import { approvedBuilds } from "../versions";

const bun = defineAddon<ForgeConfig, "bun">({
	id: "bun",
	name: "Bun Workspace",
	version: "0.1.0",
	category: "packageManager",
	exclusive: true,
	targetMode: "single",
	when: (config) => config.packageManager === "Bun",
	contribute: () => [
		workspaceJson("rootPackageJson", ({ referenced }) => {
			const trustedDependencies = approvedBuilds(referenced);
			return trustedDependencies.length === 0 ? {} : { trustedDependencies };
		}),
	],
});

export const bunMetadata = {
	description:
		"Configures Bun workspace behavior and trusts the build scripts managed Forge projects rely on.",
	experimental: false,
	hidden: false,
	id: "bun",
	keywords: ["bun", "package manager", "workspace"],
	kind: "addon",
	name: "Bun Workspace",
	summary: "Set up Bun workspace support.",
} as const satisfies FirstPartyAddonMetadata;

export default bun;
