import { defineAddon, workspaceJson } from "@ryuugg/core";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { approvedBuilds } from "../versions";

const bun = defineAddon<ResolvedForgeConfig, "bun">({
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

export default catalogued(bun, {
	description:
		"Configures Bun workspace behavior and trusts the build scripts managed Forge projects rely on.",
	keywords: ["bun", "package manager", "workspace"],
	summary: "Set up Bun workspace support.",
});
