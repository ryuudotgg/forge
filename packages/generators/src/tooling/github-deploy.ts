import {
	defineAddon,
	derivedTextFile,
	ForgeError,
	Refusal,
} from "@ryuugg/core";
import { Effect } from "effect";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { deploymentTarget } from "./deploy-targets";
import { ciCommands } from "./github-ci";
import { toolingRecipes } from "./templates";

const path = ".github/workflows/deploy.yml";
export const githubDeployFiles = [path, ".github/workflows/deploy.yaml"];

const githubDeploy = defineAddon<ResolvedForgeConfig, "github-deploy">({
	id: "github-deploy",
	name: "GitHub Deploy",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	dependencies: [{ id: "github-ci", type: "addon" }],
	when: (config) => hasAddon(config, "github-deploy"),
	contribute: ({ config }) => {
		const { issue, target } = deploymentTarget(config);
		if (issue !== undefined) throw new Refusal({ message: issue });

		const { directory, setup, token, variables } = target;
		const settings = [
			`${token}: \${{ secrets.${token} }}`,
			...variables.map((key) => `${key}: \${{ vars.${key} }}`),
		];
		const required = [token, ...variables].map(
			(key) => `: "\${${key}:?Set ${key} in production}"`,
		);

		return [
			derivedTextFile(path, (project) => {
				const root =
					directory === "root"
						? "."
						: project.modules.find(({ key }) => key === directory)?.root;
				if (!root || root.includes("${{"))
					return Effect.fail(
						new ForgeError({
							message: `Invalid Deployment Directory: github-deploy needs a valid ${directory} directory.`,
						}),
					);

				return Effect.succeed(
					templates.render(toolingRecipes["github/deploy.yml"], {
						...ciCommands(config),
						DIRECTORY: JSON.stringify(root),
						INSTALL:
							directory === "root"
								? ""
								: "      - uses: ./tooling/github/setup\n",
						SETUP: setup.replaceAll("\n", "\n          "),
						SETTINGS: settings.join("\n          "),
						REQUIRE: required.join("\n          "),
						COMMAND: target.command,
					}),
				);
			}),
		];
	},
});

export default catalogued(githubDeploy, {
	description:
		"Run CI checks and deploy from the default branch with GitHub Actions. Configure required reviewers and credentials in the production environment before use.",
	keywords: ["deployment", "github", "tooling"],
	summary: "Deploy manually with GitHub CI and one deployment provider.",
});
