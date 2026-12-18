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
import { optionalAddonIssue } from "./availability";
import { dockerfilePath, ignorePath } from "./docker-api";
import { toolingRecipes } from "./templates";

const path = "fly.toml";
export const flyApiFiles = [path];

const flyApi = defineAddon<ResolvedForgeConfig, "fly-api">({
	id: "fly-api",
	name: "Fly.io API",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	dependencies: [{ id: "docker-api", type: "addon" }],
	when: (config) => hasAddon(config, "fly-api"),
	contribute: ({ config }) => {
		const message = optionalAddonIssue("fly-api", config);
		if (message !== undefined) throw new Refusal({ message });

		const settings = templates.render(toolingRecipes[path], {
			DOCKERFILE: dockerfilePath,
			IGNORE_FILE: ignorePath,
			PORT: "8080",
		});

		return [
			leafTextFile(projectTarget(), path, settings, { update: "starter" }),
		];
	},
});

export default catalogued(flyApi, {
	description:
		"Write fly.toml to build Dockerfile.api, enforce HTTPS and check the Hono API at /. Requires docker-api.",
	keywords: ["deployment", "docker", "fly", "hono"],
	summary: "Configure Fly.io to deploy the Hono API with Docker API.",
});
