import {
	defineAddon,
	leafTextFile,
	projectTarget,
	Refusal,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { localServiceNames, optionalAddonIssue } from "./availability";
import { toolingRecipes } from "./templates";

export const localServicesFiles = [
	"compose",
	"docker-compose",
	"compose.override",
	"docker-compose.override",
].flatMap((name) => [`${name}.yaml`, `${name}.yml`]);

const compose = defineAddon<ResolvedForgeConfig, "local-services">({
	id: "local-services",
	name: "Local Services",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "local-services"),
	contribute: ({ config }) => {
		const message = optionalAddonIssue("local-services", config);
		if (message !== undefined) throw new Refusal({ message });

		const services = localServiceNames(config);
		const content = [
			"services:",
			...services.map((name) =>
				templates.render(toolingRecipes[`${name}.yaml`], {}).trimEnd(),
			),
			"volumes:",
			...services.map((name) => `  ${name}-data:`),
			"",
		].join("\n");

		return [
			leafTextFile(projectTarget(), "compose.yaml", content, {
				mergeKind: "yaml",
			}),
		];
	},
});

export default catalogued(compose, {
	description:
		"Write a Docker Compose file for PostgreSQL without a hosted provider, Redis for redis-cache, or both. You start and stop the services.",
	keywords: ["compose", "docker", "postgresql", "redis"],
	summary: "Run local PostgreSQL or Redis Cache with Docker Compose.",
});
