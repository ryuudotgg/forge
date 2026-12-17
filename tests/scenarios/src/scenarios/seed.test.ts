import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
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

it("reports fixture refusals without changing an occupied target", async () => {
	await withScenarioWorkspace("seed-occupied", async (workspace) => {
		const file = join(workspace.projectRoot, "mine.txt");
		await writeFile(file, "keep me");

		const cwd = process.cwd();
		const exit = process.exit;
		await expect(seedProject(workspace, { web: "nextjs" })).rejects.toThrow(
			/already holds mine.txt/,
		);
		expect(process.cwd()).toBe(cwd);
		expect(process.exit).toBe(exit);
		expect(await readFile(file, "utf8")).toBe("keep me");
	});
});

it("rejects invalid fixture selections before generation", async () => {
	await withScenarioWorkspace("seed-invalid", async (workspace) => {
		await expect(
			seedProject(workspace, {
				web: "nextjs",
				orm: "drizzle",
				database: "none",
			}),
		).rejects.toThrow(/An ORM needs a database/);
	});
});
