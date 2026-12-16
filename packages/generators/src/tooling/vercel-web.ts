import {
	defineAddon,
	ensuredModuleTarget,
	leafTextFile,
	Refusal,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { primaryWebAppName } from "../web-apps";
import { optionalAddonIssue } from "./availability";

export const vercelConfig = {
	$schema: "https://openapi.vercel.sh/vercel.json",
	framework: "nextjs",
	installCommand: "pnpm --recursive install --frozen-lockfile",
	buildCommand: "pnpm run build",
};

const vercelWeb = defineAddon<ResolvedForgeConfig, "vercel-web">({
	id: "vercel-web",
	name: "Vercel Web",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "vercel-web"),
	contribute: ({ config }) => {
		const message = optionalAddonIssue("vercel-web", config);
		if (message !== undefined) throw new Refusal({ message });

		return [
			leafTextFile(
				ensuredModuleTarget(primaryWebAppName(config)),
				"vercel.json",
				`${JSON.stringify(vercelConfig, null, 2)}\n`,
			),
		];
	},
});

export default catalogued(vercelWeb, {
	description:
		"Write vercel.json for one self-hosted Next.js app using pnpm, without RPC or a worker. The project README lists Vercel build and environment settings.",
	keywords: ["deployment", "nextjs", "vercel"],
	summary: "Configure a Next.js app for Vercel.",
});
