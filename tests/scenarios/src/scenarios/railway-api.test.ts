import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { dockerBase, railwayProjects } from "../docker-configs";
import {
	addAddon,
	createProject,
	expectRun,
	projectTree,
	readJson,
	removeAddon,
	runForge,
	updateProject,
	withScenarioWorkspace,
} from "../utils/harness";
import { packPackage } from "../utils/packed";

const source = "https://railway.com/railway.schema.json";
const fixture = await readFile(
	new URL("../fixtures/railway.schema.json.fixture", import.meta.url),
);
const validate = new Ajv2020({ strict: false }).compile(
	JSON.parse(fixture.toString()),
);

describe("railway-api", () => {
	it("rejects an unknown builder and a non-string health check against the pinned schema", () => {
		expect(createHash("sha256").update(fixture).digest("hex"), source).toBe(
			"0302fd53109298d9c277dbaedae772630506d8da43636e69875268a8782dd68f",
		);

		expect(validate({ build: { builder: "Docker" } })).toBe(false);
		expect(validate({ deploy: { healthcheckPath: 1 } })).toBe(false);
	});

	it.each(railwayProjects)(
		"configures the $authentication image at the repository root",
		async (config) => {
			await withScenarioWorkspace("railway", async (workspace) => {
				await createProject(workspace, config);
				const root = workspace.projectRoot;
				const settings = await readJson<unknown>(join(root, "railway.json"));
				expect(validate(settings), JSON.stringify(validate.errors)).toBe(true);
				expect(settings).toEqual({
					$schema: source,
					build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile.api" },
					deploy: { healthcheckPath: "/", drainingSeconds: 10 },
				});

				const dockerfile = await readFile(join(root, "Dockerfile.api"), "utf8");
				expect(dockerfile).not.toContain("--mount=type=cache");
				expect(dockerfile.match(/^[ \t]*(?:ARG|ENV)\b.*/gim)).toEqual([
					"ENV NODE_ENV=production",
				]);

				const server = await readFile(
					join(root, "apps/server/src/index.ts"),
					"utf8",
				);
				expect(server).toContain("port: env.PORT");

				const readme = await readFile(join(root, "README.md"), "utf8");
				const section =
					readme.split("## Deploy the API to Railway")[1]?.split("\n## ")[0] ??
					"";
				for (const term of [
					"repository root",
					"Dockerfile.api",
					"Networking",
					"VITE_SERVER_URL",
					"WEB_URL",
					"PORT",
					"Deploy Latest Commit",
					"Rollback",
				])
					expect(section).toContain(term);

				for (const name of [
					"APP_ORIGIN",
					"DATABASE_URL",
					"DATABASE_DIRECT_URL",
					"AUTH_SECRET",
					"AUTH_CLIENT_IP_HEADER",
				])
					expect(section.includes(name), name).toBe(
						config.authentication === "better-auth",
					);
			});
		},
	);

	it.each([
		{ addons: ["railway-api"], issue: /railway-api.*docker-api/ },
		{
			addons: ["docker-api", "railway-api"],
			backend: "express",
			issue: /docker-api.*Hono/,
		},
		{
			addons: ["docker-api", "railway-api", "cloudflare-api"],
			issue: /railway-api.*cloudflare-api/,
		},
		{ addons: ["vercel-web", "railway-api"], issue: /vercel-web.*railway-api/ },
	])(
		"refuses invalid selections before writing $addons",
		async ({ issue, ...selection }) => {
			await withScenarioWorkspace("railway-invalid", async (workspace) => {
				await expect(
					createProject(workspace, { ...dockerBase, ...selection }),
				).rejects.toThrow(issue);
				expect(await projectTree(workspace.projectRoot)).toEqual({});
			});
		},
	);

	it("previews, adds, updates and removes Railway with the packaged CLI", async () => {
		await withScenarioWorkspace("railway-packed", async (workspace) => {
			const { workspaceRoot, projectRoot: root } = workspace;
			const { tarballPath } = await packPackage("cli", workspaceRoot);
			await expectRun(workspace, "tar", [
				"-xzf",
				tarballPath,
				"-C",
				workspaceRoot,
			]);
			const cli = { cliPath: join(workspaceRoot, "package/dist/index.mjs") };
			await createProject(workspace, { ...dockerBase, addons: [] }, cli);
			const plain = await projectTree(root);
			await expect(addAddon(root, "railway-api", cli)).rejects.toThrow(
				/railway-api.*docker-api/,
			);
			expect(await projectTree(root)).toEqual(plain);

			await addAddon(root, "docker-api", cli);
			const before = await projectTree(root);
			expect(before["railway.json"]).toBeUndefined();
			const preview = await runForge(
				root,
				["add", "railway-api", "--dry-run"],
				cli,
			);
			expect(preview.stdout).toContain("railway.json");
			expect(await projectTree(root)).toEqual(before);

			await addAddon(root, "railway-api", cli);
			const added = await projectTree(root);
			expect(added["railway.json"]).toBeDefined();
			expect(added["README.md"]).not.toBe(before["README.md"]);
			expect(
				await readFile(join(root, "Dockerfile.api"), "utf8"),
			).not.toContain("--mount=type=cache");

			await expect(removeAddon(root, "docker-api", cli)).rejects.toThrow(
				/Railway API|railway-api/,
			);
			await expect(addAddon(root, "cloudflare-api", cli)).rejects.toThrow(
				"railway-api",
			);
			expect(await projectTree(root)).toEqual(added);

			await updateProject(root, cli);
			const updated = await projectTree(root);
			await updateProject(root, cli);
			expect(await projectTree(root)).toEqual(updated);

			await removeAddon(root, "railway-api", cli);
			const removed = await projectTree(root);
			expect(removed["railway.json"]).toBeUndefined();
			expect(removed["README.md"]).toBe(before["README.md"]);
			expect(removed["Dockerfile.api"]).toBe(before["Dockerfile.api"]);
			for (const path of [
				"Dockerfile.api.dockerignore",
				"package.json",
				"apps/server/package.json",
				"pnpm-workspace.yaml",
			]) {
				expect(added[path], path).toBe(before[path]);
				expect(removed[path], path).toBe(before[path]);
			}
		});
	});

	it("refuses both Railway config names and preserves edits after installation", async () => {
		await withScenarioWorkspace("railway-owned", async (workspace) => {
			const root = workspace.projectRoot;
			await createProject(workspace, dockerBase);
			for (const name of ["railway.json", "railway.toml"]) {
				const path = join(root, name);
				await writeFile(path, "");
				const before = await projectTree(root);
				await expect(addAddon(root, "railway-api")).rejects.toThrow(name);
				expect(await projectTree(root)).toEqual(before);
				await rm(path);
			}

			await addAddon(root, "railway-api");
			const file = join(root, "railway.json");
			const edited = '{"deploy":{"healthcheckPath":"/ready"}}\n';
			await writeFile(file, edited);
			await updateProject(root);
			expect(await readFile(file, "utf8")).toBe(edited);
			await removeAddon(root, "railway-api");
			expect(await readFile(file, "utf8")).toBe(edited);
		});
	});
});
