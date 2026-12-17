import { it } from "vitest";
import { equalProjects } from "../byte-identity";
import {
	createProject,
	seedProject,
	withScenarioWorkspace,
} from "../utils/harness";

it.each([
	{ web: "nextjs" },
	{
		web: "tanstack-router",
		webName: "site",
		webApps: [{ name: "admin", framework: "nextjs" }],
		backend: "hono",
		orm: "drizzle",
		database: "postgresql",
		authentication: "better-auth",
		style: "tailwind",
		addons: ["vitest", "github-ci"],
	},
])(
	"seeds the same files and state as forge create for $web",
	async (config) => {
		await withScenarioWorkspace("cli", async (cli) => {
			await withScenarioWorkspace("seed", async (seed) => {
				await Promise.all([
					createProject(cli, config),
					seedProject(seed, config),
				]);
				await equalProjects(cli.projectRoot, seed.projectRoot);
			});
		});
	},
);
