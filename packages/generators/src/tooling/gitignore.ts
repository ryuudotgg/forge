import { defineAddon, projectTarget, surfaceLines } from "@ryuugg/core";
import {
	frameworkIgnoreDirs,
	frameworksInPlay,
} from "../registry/frameworks-in-play";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";

const gitignore = defineAddon<ResolvedForgeConfig, "gitignore">({
	id: "gitignore",
	name: ".gitignore",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: () => true,
	contribute: ({ config, frameworks }) => {
		const buildLines = ["dist/", "build/", "out/", ".turbo/", ".cache/"];

		buildLines.push(
			...frameworkIgnoreDirs(frameworksInPlay(config, frameworks)),
		);

		return [
			surfaceLines(projectTarget(), "gitignore", ["node_modules/"], {
				section: "Dependencies",
			}),
			surfaceLines(projectTarget(), "gitignore", buildLines, {
				section: "Build",
			}),
			surfaceLines(projectTarget(), "gitignore", [".vercel/"], {
				section: "Vercel",
			}),
			surfaceLines(projectTarget(), "gitignore", ["coverage/"], {
				section: "Testing",
			}),
			surfaceLines(
				projectTarget(),
				"gitignore",
				[
					".env",
					".env.local",
					".env.development.local",
					".env.test.local",
					".env.production.local",
				],
				{ section: "Environment" },
			),
			surfaceLines(projectTarget(), "gitignore", ["npm-debug.log*"], {
				section: "Debug",
			}),
			surfaceLines(
				projectTarget(),
				"gitignore",
				[".DS_Store", "Thumbs.db", "*.pem"],
				{ section: "Misc" },
			),
			surfaceLines(
				projectTarget(),
				"gitignore",
				[
					".forge/state.json",
					".forge/.staging-*",
					".forge/declined/",
					".forge/command.lock*",
				],
				{ section: "Forge" },
			),
		];
	},
});

export default catalogued(gitignore, {
	description:
		"Adds Forge's managed .gitignore entries for common generated outputs and tooling.",
	keywords: ["git", "gitignore", "tooling"],
	summary: "Add managed .gitignore entries.",
});
