import { createHash } from "node:crypto";
import { readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Ajv } from "ajv";
import { parse } from "smol-toml";
import { describe, expect, it } from "vitest";
import { dockerBase, flyProjects } from "../docker-configs";
import { parseFlyConfig } from "../fly-config";
import {
	addAddon,
	createProject,
	expectRun,
	projectTree,
	removeAddon,
	runForge,
	type ScenarioProject,
	updateProject,
	withScenarioWorkspace,
} from "../utils/harness";
import { packPackage } from "../utils/packed";

const source = "https://www.schemastore.org/fly.json";
const fixture = await readFile(
	new URL("../fixtures/fly.json.fixture", import.meta.url),
);
const validate = new Ajv({ strict: false }).compile(
	JSON.parse(fixture.toString()),
);

async function packedCli(workspace: ScenarioProject) {
	const { workspaceRoot } = workspace;
	const { tarballPath } = await packPackage("cli", workspaceRoot);
	await expectRun(workspace, "tar", ["-xzf", tarballPath, "-C", workspaceRoot]);
	return { cliPath: join(workspaceRoot, "package/dist/index.mjs") };
}

describe("fly-api", () => {
	it("rejects invalid service types and mismatched ports even when both ports are valid", async () => {
		expect(createHash("sha256").update(fixture).digest("hex"), source).toBe(
			"eeb33ca37afc2db32fd108d9fa3b26625ca2798463fa64e533e41cc80a2997fb",
		);
		expect(validate({ http_service: { internal_port: "8080" } })).toBe(false);

		const mismatched = await readFile(
			new URL("../fixtures/fly-port-mismatch.toml", import.meta.url),
			"utf8",
		);
		expect(validate(parse(mismatched))).toBe(true);
		expect(() => parseFlyConfig(mismatched)).toThrow("Fly Port Mismatch");
	});

	it.each(flyProjects)(
		"prepares the $authentication API for a named deployment",
		async (config) => {
			await withScenarioWorkspace("fly", async (workspace) => {
				await createProject(workspace, config, await packedCli(workspace));
				const root = workspace.projectRoot;
				const { settings } = parseFlyConfig(
					await readFile(join(root, "fly.toml"), "utf8"),
				);
				expect(validate(settings), JSON.stringify(validate.errors)).toBe(true);
				expect(settings).toEqual({
					build: {
						dockerfile: "Dockerfile.api",
						ignorefile: "Dockerfile.api.dockerignore",
					},
					env: { PORT: "8080" },
					http_service: {
						internal_port: 8080,
						force_https: true,
						checks: [expect.objectContaining({ method: "GET", path: "/" })],
					},
				});

				const readme = await readFile(join(root, "README.md"), "utf8");
				const section =
					readme.split("## Deploy the API to Fly.io")[1]?.split("\n## ")[0] ??
					"";
				for (const term of [
					'flyctl apps create "$FLY_APP"',
					"WEB_URL",
					"VITE_SERVER_URL",
					"flyctl secrets import",
					"flyctl checks list",
					config.authentication === "better-auth"
						? "https://api.example.com/"
						: "https://$FLY_APP.fly.dev/",
					"flyctl releases --image",
					'flyctl deploy --app "$FLY_APP" --image "$IMAGE"',
				])
					expect(section).toContain(term);

				for (const name of [
					"flyctl certs add",
					"AUTH_CLIENT_IP_HEADER=fly-client-ip",
					"APP_ORIGIN",
					"AUTH_SECRET",
					"DATABASE_URL",
					"DATABASE_DIRECT_URL",
				])
					expect(section.includes(name), name).toBe(
						config.authentication === "better-auth",
					);

				const deploy = section.match(
					/`(flyctl deploy --app "\$FLY_APP")`/,
				)?.[1];
				expect(deploy).toBeDefined();
				const mock = await expectRun(workspace, "sh", [
					"-c",
					[
						'flyctl() { printf "%s\\n" "$@"; }',
						"FLY_APP=custom-hono-api",
						deploy,
					].join("\n"),
				]);
				expect(mock.stdout.trim().split("\n")).toEqual([
					"deploy",
					"--app",
					"custom-hono-api",
				]);
			});
		},
	);

	it.each([
		{ addons: ["fly-api"], issue: /fly-api.*docker-api/ },
		{
			addons: ["docker-api", "fly-api", "railway-api"],
			issue: /fly-api.*railway-api/,
		},
		{ addons: ["cloudflare-api", "fly-api"], issue: /cloudflare-api.*fly-api/ },
		{ addons: ["vercel-web", "fly-api"], issue: /vercel-web.*fly-api/ },
	])("refuses $addons before writing", async ({ addons, issue }) => {
		await withScenarioWorkspace("fly-refused", async (workspace) => {
			await expect(
				createProject(workspace, { ...dockerBase, addons }),
			).rejects.toThrow(issue);
			expect(await projectTree(workspace.projectRoot)).toEqual({});
		});
	});

	it("previews, adds, updates and removes Fly.io with the packaged CLI", async () => {
		await withScenarioWorkspace("fly-packed", async (workspace) => {
			const root = workspace.projectRoot;
			const cli = await packedCli(workspace);
			await createProject(workspace, { ...dockerBase, addons: [] }, cli);
			const plain = await projectTree(root);
			await expect(addAddon(root, "fly-api", cli)).rejects.toThrow(
				/fly-api.*docker-api/,
			);
			expect(await projectTree(root)).toEqual(plain);

			await addAddon(root, "docker-api", cli);
			const before = await projectTree(root);
			expect(before["fly.toml"]).toBeUndefined();
			const preview = await runForge(
				root,
				["add", "fly-api", "--dry-run"],
				cli,
			);
			expect(preview.stdout).toContain("fly.toml");
			expect(await projectTree(root)).toEqual(before);

			await addAddon(root, "fly-api", cli);
			const added = await projectTree(root);
			expect(added["fly.toml"]).toBeDefined();
			expect(added["README.md"]).not.toBe(before["README.md"]);
			await expect(removeAddon(root, "docker-api", cli)).rejects.toThrow(
				/Fly.io API|fly-api/,
			);
			await expect(addAddon(root, "railway-api", cli)).rejects.toThrow(
				"fly-api",
			);
			expect(await projectTree(root)).toEqual(added);

			await updateProject(root, cli);
			const updated = await projectTree(root);
			await updateProject(root, cli);
			expect(await projectTree(root)).toEqual(updated);

			await removeAddon(root, "fly-api", cli);
			const removed = await projectTree(root);
			expect(removed["fly.toml"]).toBeUndefined();
			expect(removed["README.md"]).toBe(before["README.md"]);
			for (const path of [
				"Dockerfile.api",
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

	it("rejects a collision and keeps a customized app on update and removal", async () => {
		await withScenarioWorkspace("fly-edited", async (workspace) => {
			const root = workspace.projectRoot;
			await createProject(workspace, {
				...dockerBase,
				addons: ["docker-api", "redis-cache"],
			});
			const file = join(root, "fly.toml");
			await writeFile(file, "");
			const before = await projectTree(root);
			await expect(addAddon(root, "fly-api")).rejects.toThrow("fly.toml");
			expect(await projectTree(root)).toEqual(before);
			await rm(file);

			await symlink("missing.toml", file);
			await expect(addAddon(root, "fly-api")).rejects.toThrow("fly.toml");
			expect(await readlink(file)).toBe("missing.toml");
			await expect(readFile(join(root, "missing.toml"))).rejects.toMatchObject({
				code: "ENOENT",
			});
			await rm(file);

			await addAddon(root, "fly-api");
			const readme = await readFile(join(root, "README.md"), "utf8");
			expect(
				readme.split("## Deploy the API to Fly.io")[1]?.split("\n## ")[0],
			).toContain("REDIS_URL");
			const edited = `app = "custom-hono-api"\n${await readFile(file, "utf8")}`;
			await writeFile(file, edited);
			await updateProject(root);
			expect(await readFile(file, "utf8")).toBe(edited);
			await removeAddon(root, "fly-api");
			expect(await readFile(file, "utf8")).toBe(edited);
		});
	});
});
