import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import {
	repoRoot,
	runCommand,
	type ScenarioProject,
	seedProject,
	tryRunForge,
	withScenarioWorkspace,
} from "../utils/harness";
import { packPackage } from "../utils/packed";
import { plantVersion, readVersion } from "../utils/versions";

const referenceConfig = {
	name: "acme",
	packageManager: "pnpm",
	slug: "acme",
	platforms: ["web"],
	web: "tanstack-router",
	webName: "app",
	backend: "hono",
	rpc: "orpc",
	orm: "drizzle",
	database: "postgresql",
	authentication: "better-auth",
	authMethods: ["passkey", "email-otp"],
	authPlugins: ["organization"],
	emailProvider: "resend",
	style: "tailwind",
	linter: "oxc",
	addons: ["vitest", "github-ci", "lefthook", "commitlint"],
};

async function plantOlderVite(
	project: ScenarioProject,
	minors: { readonly base: number; readonly project: number },
) {
	const path = "pnpm-workspace.yaml";
	const forge = readVersion(
		await readFile(join(project.projectRoot, path), "utf-8"),
		path,
		"vite",
	);

	const major = Number(/\d+/.exec(forge)?.[0]) - 1;
	await plantVersion(project, path, "vite", {
		base: `${major}.${minors.base}.0`,
		project: `${major}.${minors.project}.0`,
	});
}

const states = {
	"Up to date": async () => {},
	"Changes waiting": (project: ScenarioProject) =>
		plantOlderVite(project, { base: 0, project: 0 }),
	"Conflicting value": (project: ScenarioProject) =>
		plantOlderVite(project, { base: 1, project: 0 }),
} satisfies Record<string, (project: ScenarioProject) => Promise<void>>;

async function readmeSection(title: string): Promise<string> {
	const readme = await readFile(join(repoRoot, "README.md"), "utf-8");
	const start = readme.search(new RegExp(`^#{2,3} (?:\\S+ )?${title}$`, "m"));
	if (start === -1) throw new Error(`Missing README Section: ${title}`);

	const body = readme.indexOf("\n", start) + 1;
	const end = readme.slice(body).search(/^#{2,3} /m);
	return readme.slice(body, end === -1 ? undefined : body + end);
}

function cells(line: string): ReadonlyArray<string> {
	return line
		.slice(2, -2)
		.split(" | ")
		.map((cell) => cell.trim());
}

describe("the README", () => {
	it("ships the repository README with Docs and Stack Builder links in the CLI tarball", async () => {
		const readme = await readFile(join(repoRoot, "README.md"), "utf8");
		const header = readme.split(/^## /m)[0] ?? "";
		const links = header.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g);
		expect(Array.from(links, ([, href, label]) => [label, href])).toEqual([
			["GitHub", "https://github.com/ryuudotgg/forge"],
			["Docs", "https://forge.ryuu.gg/"],
			["Stack Builder", "https://forge.ryuu.gg/builder/"],
			["Releases", "https://github.com/ryuudotgg/forge/releases"],
			["Issues", "https://github.com/ryuudotgg/forge/issues"],
		]);

		await withScenarioWorkspace("readme-pack", async ({ workspaceRoot }) => {
			const { tarballPath } = await packPackage("cli", workspaceRoot);
			const result = await runCommand(
				"tar",
				["-xOzf", tarballPath, "package/README.md"],
				{ cwd: workspaceRoot },
			);

			expect(result.exitCode, result.stderr).toBe(0);
			expect(result.stdout).toBe(readme);
		});
	});

	it("builds and runs the CLI from source as its install section says", async () => {
		await withScenarioWorkspace("readme-source", async (workspace) => {
			const section = await readmeSection("Install");
			const block = /```bash\n(git clone [\s\S]*?)```/.exec(section)?.[1] ?? "";
			const url = "https://github.com/ryuudotgg/forge.git";
			expect(block).toContain(`git clone ${url}\ncd forge\n`);

			await writeFile(
				join(workspace.workspaceRoot, "install.sh"),
				block.replace(url, '"$SOURCE_REPO" forge'),
			);

			const result = await runCommand(
				"bash",
				["-euo", "pipefail", "install.sh"],
				{ cwd: workspace.workspaceRoot, env: { SOURCE_REPO: repoRoot } },
			);

			expect(result.exitCode, result.stdout + result.stderr).toBe(0);
			expect(stripVTControlCharacters(result.stdout)).toContain(
				"Usage: forge [command] [options]",
			);
		});
	}, 600_000);

	it("states the exit status of each update command on the reference project", async () => {
		const lines = (await readmeSection("Keeping a project current"))
			.split("\n")
			.filter((line) => line.startsWith("| "));

		const [header = [], ...rows] = lines
			.filter((line) => !line.startsWith("| ---"))
			.map(cells);

		const columns = header.slice(2);
		expect(columns).toEqual(Object.keys(states));
		expect(rows.map(([command]) => command)).toEqual([
			"`forge update --check`",
			"`forge update --dry-run`",
			"`forge update --diff`",
			"`forge update`",
			"`forge update --keep-user`",
			"`forge update --accept-forge`",
		]);

		await withScenarioWorkspace("readme-update", async (workspace) => {
			await seedProject(workspace, referenceConfig);

			for (const [command = "", , ...statuses] of rows) {
				const args = command.slice("`forge ".length, -1).split(" ");
				for (const [index, column] of columns.entries()) {
					const projectRoot = join(workspace.workspaceRoot, "row");
					await rm(projectRoot, { recursive: true, force: true });
					await cp(workspace.projectRoot, projectRoot, { recursive: true });

					await Object.values(states)[index]?.({ ...workspace, projectRoot });
					const result = await tryRunForge(projectRoot, args, {
						workspaceRoot: workspace.workspaceRoot,
					});

					expect(
						result.exitCode,
						`forge ${args.join(" ")} (${column})\n${result.stdout}${result.stderr}`,
					).toBe(Number(statuses[index]?.match(/^\d$/)?.[0] ?? Number.NaN));
				}
			}
		});
	}, 600_000);
});
