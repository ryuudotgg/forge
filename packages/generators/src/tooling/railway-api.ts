import {
	defineAddon,
	leafTextFile,
	projectTarget,
	Refusal,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { optionalAddonIssue } from "./availability";
import { dockerfilePath } from "./docker-api";

const path = "railway.json";
export const railwayApiFiles = [path, "railway.toml"];

const settings = {
	$schema: "https://railway.com/railway.schema.json",
	build: { builder: "DOCKERFILE", dockerfilePath },
	deploy: { healthcheckPath: "/", drainingSeconds: 10 },
};

const railwayApi = defineAddon<ResolvedForgeConfig, "railway-api">({
	id: "railway-api",
	name: "Railway API",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	dependencies: [{ id: "docker-api", type: "addon" }],
	when: (config) => hasAddon(config, "railway-api"),
	contribute: ({ config }) => {
		const message = optionalAddonIssue("railway-api", config);
		if (message !== undefined) throw new Refusal({ message });

		const json = `${JSON.stringify(settings, null, 2)}\n`;
		return [leafTextFile(projectTarget(), path, json, { update: "starter" })];
	},
});

export default catalogued(railwayApi, {
	description:
		"Write railway.json to build Dockerfile.api and check the Hono API at /. Requires docker-api.",
	keywords: ["deployment", "docker", "hono", "railway"],
	summary: "Configure Railway to deploy the Hono API with Docker API.",
});
