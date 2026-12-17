import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { composeProjects, dockerBase } from "../docker-configs";
import {
	addAddon,
	createProject,
	expectRun,
	pathExists,
	projectTree,
	removeAddon,
	runForge,
	updateProject,
	withScenarioWorkspace,
} from "../utils/harness";
import { packPackage } from "../utils/packed";

const source =
	"https://raw.githubusercontent.com/compose-spec/compose-spec/2109aa20513b6aa60c40c994b7b1496911734187/schema/compose-spec.json";

const fixture = await readFile(
	new URL("../fixtures/compose-spec.json.fixture", import.meta.url),
);

const validate = new Ajv2020({ strict: false }).compile({
	...JSON.parse(fixture.toString()),
	$id: source,
});

describe("local-services", () => {
	it("rejects unknown service properties", () => {
		expect(validate({ services: { redis: { healthchek: {} } } })).toBe(false);
	});

	it("checks the upstream Compose schema and rejects invalid ports", () => {
		expect(createHash("sha256").update(fixture).digest("hex")).toBe(
			"49eb9a1e1de41315949f302f8e6221bb42acd6038977f7c0974e38596ec4cdf6",
		);

		expect(validate({ services: { redis: { ports: 6379 } } })).toBe(false);
	});

	it.each(composeProjects)(
		"generates only $services",
		async ({ config, services }) => {
			await withScenarioWorkspace("compose", async (workspace) => {
				await createProject(workspace, config);
				const read = (name: string) =>
					readFile(join(workspace.projectRoot, name), "utf8");

				const compose = parse(await read("compose.yaml"));
				expect(validate(compose), JSON.stringify(validate.errors)).toBe(true);
				expect(Object.keys(compose.services).sort()).toEqual(services);
				expect(Object.keys(compose.volumes).sort()).toEqual(
					services.map((name) => `${name}-data`),
				);

				const readme = await read("README.md");
				for (const name of services) {
					const pg = name === "postgres";
					const port = pg ? 5432 : 6379;
					const key = pg ? "POSTGRES_PORT" : "REDIS_PORT";
					const service = compose.services[name];
					expect(service.image).toMatch(
						new RegExp(`^${name}:.+@sha256:[a-f0-9]{64}$`),
					);

					expect(service.ports).toEqual([
						`127.0.0.1:\${${key}:-${port}}:${port}`,
					]);

					expect(service.volumes).toEqual([
						`${name}-data:${pg ? "/var/lib/postgresql/data" : "/data"}`,
					]);

					expect(service.healthcheck.test).toContain(
						pg ? "pg_isready" : "redis-cli",
					);

					expect(readme).toContain(key);
					expect(readme).toContain(pg ? "DATABASE_DIRECT_URL" : "REDIS_URL");
				}

				expect(readme).toContain("docker compose down --volumes");
				expect(
					await pathExists(join(workspace.projectRoot, "Dockerfile.api")),
				).toBe(config.addons.includes("docker-api"));
			});
		},
	);

	it("rejects an empty selection and leaves a hosted database alone", async () => {
		await withScenarioWorkspace("compose-hosted", async (workspace) => {
			const hosted = {
				...dockerBase,
				database: "postgresql",
				orm: "drizzle",
				databaseProvider: "neon",
			};

			await expect(
				createProject(workspace, { ...hosted, addons: ["local-services"] }),
			).rejects.toThrow(/local-services.*redis-cache/);

			const root = workspace.projectRoot;
			expect(await projectTree(root)).toEqual({});

			await createProject(workspace, { ...hosted, addons: ["redis-cache"] });
			const before = await projectTree(root);
			const preview = await runForge(root, [
				"add",
				"local-services",
				"--dry-run",
			]);

			expect(preview.stdout).toContain("compose.yaml");
			expect(await projectTree(root)).toEqual(before);

			await addAddon(root, "local-services");
			const file = join(root, "compose.yaml");
			const contents = await readFile(file, "utf8");
			expect(Object.keys(parse(contents).services)).toEqual(["redis"]);
			expect(contents).not.toContain("postgres");

			await updateProject(root);
			const updated = await projectTree(root);
			await updateProject(root);
			expect(await projectTree(root)).toEqual(updated);

			await expect(removeAddon(root, "redis-cache")).rejects.toThrow(
				/local-services|Local Services/,
			);

			expect(await projectTree(root)).toEqual(updated);
			await removeAddon(root, "local-services");
			expect(await pathExists(file)).toBe(false);
			expect(await pathExists(join(root, "apps/server/src/cache.ts"))).toBe(
				true,
			);
		});
	});

	it("uses the default PostgreSQL provider after a late ORM install", async () => {
		await withScenarioWorkspace("compose-packed", async (workspace) => {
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
			await addAddon(root, "drizzle", cli);
			await addAddon(root, "local-services", cli);
			const file = join(root, "compose.yaml");
			expect(Object.keys(parse(await readFile(file, "utf8")).services)).toEqual(
				["postgres"],
			);

			await expect(removeAddon(root, "drizzle", cli)).rejects.toThrow(
				"local-services",
			);

			await removeAddon(root, "local-services", cli);
			expect(await pathExists(file)).toBe(false);
		});
	});

	it("keeps image edits when Redis Cache changes", async () => {
		await withScenarioWorkspace("compose-selection", async (workspace) => {
			const root = workspace.projectRoot;
			await createProject(workspace, {
				...dockerBase,
				database: "postgresql",
				orm: "drizzle",
				addons: ["local-services"],
			});

			const file = join(root, "compose.yaml");
			const before = (await readFile(file, "utf8")).replace(
				/image: .+/,
				"image: postgres:17-alpine",
			);

			await writeFile(file, before);
			await addAddon(root, "redis-cache");
			expect(
				Object.keys(parse(await readFile(file, "utf8")).services).sort(),
			).toEqual(["postgres", "redis"]);

			await removeAddon(root, "redis-cache");
			expect(await readFile(file, "utf8")).toBe(before);
		});
	});

	it("preserves edited Compose files during update and removal", async () => {
		await withScenarioWorkspace("compose-owned", async (workspace) => {
			const root = workspace.projectRoot;
			await createProject(workspace, {
				...dockerBase,
				addons: ["redis-cache", "local-services"],
			});

			const file = join(root, "compose.yaml");
			const edited = `${await readFile(file, "utf8")}x-custom: true\n`;
			await writeFile(file, edited);

			await updateProject(root);
			await expect(removeAddon(root, "local-services")).rejects.toThrow(
				"compose.yaml",
			);

			expect(await readFile(file, "utf8")).toBe(edited);

			const backup = join(root, "compose.backup.yaml");
			await rename(file, backup);
			await removeAddon(root, "local-services");
			expect(await readFile(backup, "utf8")).toBe(edited);
		});
	});

	it("rejects existing Compose files before writing", async () => {
		await withScenarioWorkspace("compose-collision", async (workspace) => {
			const root = workspace.projectRoot;
			await createProject(workspace, {
				...dockerBase,
				addons: ["redis-cache"],
			});

			const file = join(root, "compose.yaml");
			await writeFile(file, "services: {}\n");

			for (const name of ["compose.yaml", "docker-compose.yml"]) {
				if (name !== "compose.yaml") await rename(file, join(root, name));
				const before = await projectTree(root);
				await expect(addAddon(root, "local-services")).rejects.toThrow(name);
				expect(await projectTree(root)).toEqual(before);
			}
		});
	});
});
