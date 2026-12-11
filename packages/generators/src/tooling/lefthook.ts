import {
	defineAddon,
	leafTextFile,
	projectTarget,
	surfaceDependencies,
	surfaceScripts,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { deps } from "../deps";
import { toolingFor } from "../linters/tooling";
import { installHook, pmExec } from "../pm";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { toolingRecipes } from "./templates";

const lefthook = defineAddon<ResolvedForgeConfig, "lefthook">({
	id: "lefthook",
	name: "Lefthook",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "lefthook"),
	contribute: ({ config }) => {
		const pm = config.pm;

		const lines = toolingFor(config)?.preCommit(pm) ?? [];
		const preCommit =
			lines.length > 0
				? templates.render(toolingRecipes["lefthook/lefthook.yml"], {
						PRE_COMMIT_JOBS: [...lines, "git update-index --again"]
							.map((line) => `    - run: ${line}`)
							.join("\n"),
					})
				: "";

		const commitMsg = templates.render(
			toolingRecipes["lefthook/commit-msg.yml"],
			{ COMMITLINT_COMMAND: pmExec(pm, "commitlint") },
		);

		const hooks =
			[hasAddon(config, "commitlint") ? commitMsg : "", preCommit]
				.filter(Boolean)
				.join("\n") || "{}\n";

		return [
			leafTextFile(projectTarget(), "lefthook.yml", hooks),
			surfaceDependencies(projectTarget(), "rootPackageJson", [
				{ ...deps.lefthook, type: "devDependencies" },
			]),
			surfaceScripts(projectTarget(), "rootPackageJson", {
				prepare: installHook("lefthook", "lefthook install"),
			}),
		];
	},
});

export default catalogued(lefthook, {
	description:
		"Git hooks via lefthook for pre-commit formatting and commit-msg linting.",
	keywords: ["git", "hooks", "lefthook", "tooling"],
	summary: "Add lefthook git hooks.",
});
