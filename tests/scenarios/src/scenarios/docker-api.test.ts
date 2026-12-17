import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dockerBase, dockerProjects } from "../docker-configs";
import {
	addAddon,
	createProject,
	pathExists,
	projectTree,
	removeAddon,
	renameModuleRoot,
	seedProject,
	updateProject,
	withScenarioWorkspace,
} from "../utils/harness";

describe("docker-api", () => {
	it.each(dockerProjects)(
		"generates the $authentication deployment",
		async (config) => {
			await withScenarioWorkspace("docker-api", async (workspace) => {
				await createProject(workspace, config);

				const read = (file: string) =>
					readFile(join(workspace.projectRoot, file), "utf8");

				const version = (await read(".nvmrc")).trim().slice(1);
				const dockerfile = await read("Dockerfile.api");
				expect(dockerfile).toContain(
					`FROM node:${version}-bookworm-slim@sha256:`,
				);

				expect(dockerfile).toMatch(/@sha256:[a-f0-9]{64} /);
				expect(dockerfile).toContain("--frozen-lockfile");

				const firstCopy = dockerfile.indexOf("COPY . .");
				expect(firstCopy).toBeGreaterThan(0);
				expect(dockerfile.slice(0, firstCopy)).toMatch(/^RUN --mount=/m);

				expect(await read("Dockerfile.api.dockerignore")).not.toBe("");

				const readme = await read("README.md");
				expect(readme).toContain("docker build -f Dockerfile.api");
				expect(readme).toContain("pnpm check:production");
				expect(readme).toContain("docker run");
				expect(readme).toContain("-e WEB_URL");
				expect(readme.includes("-e AUTH_SECRET")).toBe(
					config.authentication === "better-auth",
				);

				expect(readme).toContain('{"ok":true}');
			});
		},
	);

	it.each([
		{ packageManager: "npm" },
		{ backend: "express" },
		{ web: "nextjs" },
		{ database: "sqlite", orm: "drizzle" },
		{ database: "postgresql", orm: "drizzle" },
		{ rpc: "trpc" },
		{ addons: ["worker", "docker-api"] },
		{ webApps: [{ name: "site", framework: "nextjs" }] },
	])("rejects unsupported selections before writing %j", async (overrides) => {
		await withScenarioWorkspace("docker-refused", async (workspace) => {
			await expect(
				createProject(workspace, { ...dockerBase, ...overrides }),
			).rejects.toThrow(/docker-api needs/);

			expect(await projectTree(workspace.projectRoot)).toEqual({});
		});
	});

	it.each(["Dockerfile.api", "Dockerfile.api.dockerignore"])(
		"refuses to adopt an existing %s",
		async (name) => {
			await withScenarioWorkspace("docker-collision", async (workspace) => {
				const root = workspace.projectRoot;
				await seedProject(workspace, { ...dockerBase, addons: [] });
				await writeFile(join(root, name), "local file\n");
				const before = await projectTree(root);

				await expect(addAddon(root, "docker-api")).rejects.toThrow(
					`${name} already exists`,
				);

				expect(await projectTree(root)).toEqual(before);
			});
		},
	);

	it("refuses a relocated server before adding the Docker files", async () => {
		await withScenarioWorkspace("docker-moved", async (workspace) => {
			const root = workspace.projectRoot;
			await seedProject(workspace, { ...dockerBase, addons: [] });
			await renameModuleRoot(root, "apps/server", "apps/api");
			await updateProject(root);
			const before = await projectTree(root);

			await expect(addAddon(root, "docker-api")).rejects.toThrow(
				"docker-api needs the server module at apps/server",
			);

			expect(await projectTree(root)).toEqual(before);
		});
	});

	it("forwards the selected sign-in credentials", async () => {
		await withScenarioWorkspace("docker-social", async (workspace) => {
			await seedProject(workspace, {
				...dockerProjects[1],
				authMethods: ["google"],
			});

			const readme = await readFile(
				join(workspace.projectRoot, "README.md"),
				"utf8",
			);

			expect(readme).toContain(
				"-e AUTH_GOOGLE_CLIENT_ID -e AUTH_GOOGLE_CLIENT_SECRET",
			);

			expect(readme).not.toContain("-e AUTH_APPLE_CLIENT_ID");
		});
	});

	it("keeps local settings and custom files across add, update and removal", async () => {
		await withScenarioWorkspace("docker-lifecycle", async (workspace) => {
			const root = workspace.projectRoot;
			await seedProject(workspace, { ...dockerBase, addons: [] });
			const env = join(root, ".env");
			const local = "WEB_URL=https://mine.example.com\n";
			await writeFile(env, local);

			const dockerfile = join(root, "Dockerfile.api");
			const ignore = join(root, "Dockerfile.api.dockerignore");
			const readme = join(root, "README.md");
			expect(await pathExists(dockerfile)).toBe(false);

			await addAddon(root, "docker-api");
			expect(await readFile(readme, "utf8")).toContain("docker build");
			expect(await pathExists(ignore)).toBe(true);

			const custom = `${await readFile(dockerfile, "utf8")}LABEL local=true\n`;
			expect(
				custom.indexOf("COPY Dockerfile.api.dockerignore"),
			).toBeGreaterThan(0);

			expect(custom.indexOf("COPY . .")).toBeGreaterThan(
				custom.indexOf("COPY Dockerfile.api.dockerignore"),
			);

			await writeFile(dockerfile, custom);
			await updateProject(root);
			const before = await projectTree(root);
			await updateProject(root);
			expect(await projectTree(root)).toEqual(before);

			await expect(addAddon(root, "worker")).rejects.toThrow(
				/docker-api needs/,
			);

			expect(await projectTree(root)).toEqual(before);

			await removeAddon(root, "docker-api");
			expect(await readFile(dockerfile, "utf8")).toBe(custom);
			expect(await pathExists(ignore)).toBe(false);
			expect(await readFile(readme, "utf8")).not.toContain("docker build");
			expect(await readFile(env, "utf8")).toBe(local);
		});
	});
});
