import {
	defineAddon,
	ensuredModuleTarget,
	leafTextFile,
	projectTarget,
	Refusal,
	surfaceDependencies,
	surfaceLines,
	surfaceScripts,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { deps } from "../deps";
import { standaloneBackendKey } from "../origins";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { optionalAddonIssue } from "./availability";
import { toolingRecipes } from "./templates";

function wranglerConfig({ slug, linter }: ResolvedForgeConfig) {
	const name = slug.slice(0, 59).replace(/[._]/g, "-");
	const config = {
		$schema: "./node_modules/wrangler/config-schema.json",
		name: `${name}-api`,
		main: "src/worker.ts",
		compatibility_date: "2026-12-01",
	};

	const json = JSON.stringify(config, null, 2);
	return linter === "oxc" ? json.replace(/\n}$/, ",\n}\n") : `${json}\n`;
}

const cloudflareApi = defineAddon<ResolvedForgeConfig, "cloudflare-api">({
	id: "cloudflare-api",
	name: "Cloudflare API",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "cloudflare-api"),
	contribute: ({ config, commandVersions }) => {
		const message = optionalAddonIssue(
			"cloudflare-api",
			config,
			commandVersions.node,
		);

		if (message !== undefined) throw new Refusal({ message });

		const server = ensuredModuleTarget(standaloneBackendKey);
		return [
			leafTextFile(server, "wrangler.jsonc", wranglerConfig(config)),
			leafTextFile(
				server,
				"src/worker.ts",
				templates.render(toolingRecipes["worker.ts"], {}),
			),
			surfaceDependencies(server, "packageJson", [
				{ ...deps.wrangler, type: "devDependencies" },
			]),
			surfaceScripts(server, "packageJson", {
				"preview:worker": "wrangler dev --local --config wrangler.jsonc",
				"deploy:worker": "wrangler deploy --config wrangler.jsonc",
			}),
			surfaceLines(projectTarget(), "gitignore", [".wrangler/", ".dev.vars*"], {
				section: "Cloudflare Workers",
			}),
		];
	},
});

export default catalogued(cloudflareApi, {
	description:
		"Preview and deploy a stateless Hono API with Wrangler. Use pnpm and one TanStack Router app.",
	keywords: ["cloudflare", "deployment", "hono", "workers"],
	summary: "Run the Hono API on Cloudflare Workers.",
});
