import {
	defineAddon,
	ensuredModuleTarget,
	leafTextFile,
	projectTarget,
	Refusal,
	surfaceDependencies,
	surfaceLines,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { envFileLine } from "../data/providers";
import { deps } from "../deps";
import { standaloneBackendKey } from "../origins";
import { catalogued } from "../registry/types";
import { redisUrl } from "../required-env";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { optionalAddonIssue } from "./availability";
import { toolingRecipes } from "./templates";

const redisCache = defineAddon<ResolvedForgeConfig, "redis-cache">({
	id: "redis-cache",
	name: "Redis Cache",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "redis-cache"),
	contribute: ({ config }) => {
		const message = optionalAddonIssue("redis-cache", config);
		if (message !== undefined) throw new Refusal({ message });

		const server = ensuredModuleTarget(standaloneBackendKey);
		return [
			surfaceDependencies(server, "packageJson", [
				{ ...deps.redis, type: "dependencies" },
			]),
			surfaceLines(
				projectTarget(),
				"rootEnvExample",
				[envFileLine(redisUrl.name, "")],
				{ section: "Redis Cache" },
			),
			leafTextFile(
				server,
				"src/cache.ts",
				templates.render(toolingRecipes["cache.ts"], {}),
			),
			leafTextFile(
				server,
				"src/cache-example.ts",
				templates.render(toolingRecipes["cache-example.ts"], {}),
			),
		];
	},
});

export default catalogued(redisCache, {
	description:
		"Add a server-only Redis client and a cache example to Hono. The example loads fresh data when Redis is unavailable.",
	keywords: ["cache", "hono", "redis"],
	summary: "Cache values in Redis on the Hono server.",
});
