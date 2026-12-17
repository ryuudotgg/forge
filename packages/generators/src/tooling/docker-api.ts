import {
	defineAddon,
	derivedTextFile,
	ForgeError,
	leafTextFile,
	projectTarget,
	Refusal,
} from "@ryuugg/core";
import { Effect } from "effect";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { dockerApiImage, optionalAddonIssue } from "./availability";
import { toolingRecipes } from "./templates";

export const dockerfilePath = "Dockerfile.api";
export const ignorePath = "Dockerfile.api.dockerignore";
export const dockerApiFiles = [dockerfilePath, ignorePath];

const dockerApi = defineAddon<ResolvedForgeConfig, "docker-api">({
	id: "docker-api",
	name: "Docker API",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "docker-api"),
	contribute: ({ config, commandVersions }) => {
		const message = optionalAddonIssue("docker-api", config);
		if (message !== undefined) throw new Refusal({ message });

		const pin = dockerApiImage(commandVersions.node);
		if (pin.issue !== undefined) throw new Refusal({ message: pin.issue });

		const modules = new Map([["server", "apps/server"]]);
		if (config.authentication === "better-auth") {
			modules.set("auth", "packages/auth");
			modules.set("db", "packages/db");
		}

		const dockerfile = templates.render(toolingRecipes[dockerfilePath], {
			MODULE_MANIFESTS: [...modules.values()]
				.map((root) => `COPY ${root}/package.json ${root}/`)
				.join("\n"),
			NODE_IMAGE: pin.image,
			NPM_CACHE: hasAddon(config, "railway-api")
				? ""
				: "--mount=type=cache,target=/root/.npm ",
		});

		const ignore = templates.render(toolingRecipes[ignorePath], {});
		return [
			derivedTextFile(
				dockerfilePath,
				(project) => {
					const roots = new Map(
						project.modules.map(({ key, root }) => [key, root]),
					);

					for (const [key, path] of modules)
						if (roots.get(key) !== path)
							return Effect.fail(
								new ForgeError({
									message: `docker-api needs the ${key} module at ${path}.`,
								}),
							);

					return Effect.succeed(dockerfile);
				},
				{ update: "starter" },
			),
			leafTextFile(projectTarget(), ignorePath, ignore, { update: "starter" }),
		];
	},
});

export default catalogued(dockerApi, {
	description:
		"Build the Hono server for a pnpm TanStack Router project. The image runs as the node user and excludes the web app and local settings.",
	keywords: ["deployment", "docker", "hono", "pnpm"],
	summary: "Build a Docker image for the Hono API.",
});
