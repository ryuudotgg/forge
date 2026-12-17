import { createHash } from "node:crypto";
import {
	appendFile,
	mkdir,
	readFile,
	rename,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { catalogRef } from "@ryuugg/generators";
import { Schema } from "effect";
import { validate } from "jsonschema";
import { describe, expect, it } from "vitest";
import { dockerBase } from "../docker-configs";
import { cloudflareApiConfig, wranglerSchemaDigest } from "../smoke-configs";
import {
	addAddon,
	commitFixture,
	createProject,
	expectRun,
	projectTree,
	readJson,
	removeAddon,
	renameModuleRoot,
	runForge,
	seedProject,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

describe("cloudflare-api", () => {
	it("generates a local preview and an explicit deployment using the pinned Wrangler schema", async () => {
		await withScenarioWorkspace("cloudflare", async (workspace) => {
			await createProject(workspace, {
				...dockerBase,
				addons: ["cloudflare-api"],
			});

			const root = workspace.projectRoot;
			const server = join(root, "apps/server");
			const { version } = catalogRef("wrangler");
			const source = `https://unpkg.com/wrangler@${version}/config-schema.json`;
			const fixture = await readFile(
				new URL(
					`../fixtures/wrangler-${version}.json.fixture`,
					import.meta.url,
				),
			);

			expect(createHash("sha256").update(fixture).digest("hex"), source).toBe(
				wranglerSchemaDigest,
			);

			const schema = Schema.decodeUnknownSync(
				Schema.fromJsonString(Schema.JsonObject),
			)(fixture.toString());

			const config = await readJson<Record<string, unknown>>(
				join(server, "wrangler.jsonc"),
			);

			expect(validate(config, schema).errors).toEqual([]);
			expect(validate({ ...config, main: 42 }, schema).valid).toBe(false);
			expect(config).toEqual({
				$schema: "./node_modules/wrangler/config-schema.json",
				name: "acme-api",
				main: "src/worker.ts",
				compatibility_date: "2026-12-01",
			});

			expect(version).toMatch(/^\d+\.\d+\.\d+$/);
			expect(
				await readFile(join(root, "pnpm-workspace.yaml"), "utf8"),
			).toContain(`wrangler: ${version}`);

			expect(await readJson(join(server, "package.json"))).toMatchObject({
				devDependencies: { wrangler: "catalog:" },
				scripts: {
					"preview:worker": "wrangler dev --local --config wrangler.jsonc",
					"deploy:worker": "wrangler deploy --config wrangler.jsonc",
				},
			});

			const readme = await readFile(join(root, "README.md"), "utf8");
			expect(readme).toContain("pnpm preview:worker");
			expect(readme).toContain("pnpm deploy:worker");
		});
	});

	it("keeps long npm slugs within the Workers name limit", async () => {
		await withScenarioWorkspace("cloudflare-slug", async (workspace) => {
			await seedProject(workspace, {
				...cloudflareApiConfig,
				slug: `a.b_${"x".repeat(65)}`,
			});

			const config = await readJson<{ name: string }>(
				join(workspace.projectRoot, "apps/server/wrangler.jsonc"),
			);

			expect(config.name).toMatch(/^a-b-x+-api$/);
			expect(config.name.length).toBeLessThanOrEqual(63);
		});
	});

	it("adds, previews, updates twice and removes only the Worker files and settings", async () => {
		await withScenarioWorkspace("cloudflare-lifecycle", async (workspace) => {
			const root = workspace.projectRoot;
			await createProject(workspace, { ...cloudflareApiConfig, addons: [] });
			const read = (path: string) => readFile(join(root, path), "utf8");
			const routes = "apps/server/src/app.ts";
			await appendFile(
				join(root, routes),
				'\napp.get("/custom", (c) => c.text("shared"));\n',
			);

			const before = await projectTree(root);
			const preview = await runForge(root, [
				"add",
				"cloudflare-api",
				"--dry-run",
			]);

			expect(preview.stdout).toContain("apps/server/wrangler.jsonc");
			expect(await projectTree(root)).toEqual(before);

			await addAddon(root, "cloudflare-api");
			expect(await read("apps/server/src/worker.ts")).toContain("./app.js");
			expect((await projectTree(root))[routes]).toBe(before[routes]);
			expect((await projectTree(root))["apps/server/src/index.ts"]).toBe(
				before["apps/server/src/index.ts"],
			);

			expect(await read(".gitignore")).toContain(".dev.vars");
			expect(await read("pnpm-workspace.yaml")).toContain("workerd: true");

			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);

			await updateProject(root);
			const updated = await projectTree(root);
			await updateProject(root);
			expect(await projectTree(root)).toEqual(updated);

			const backup = ".dev.vars.local";
			await writeFile(join(root, backup), "");
			await expectRun(workspace, "git", ["check-ignore", backup]);

			const protectedTree = await projectTree(root);
			await expect(removeAddon(root, "cloudflare-api")).rejects.toThrow(backup);
			expect(await projectTree(root)).toEqual(protectedTree);
			await expectRun(workspace, "git", ["check-ignore", backup]);

			await rm(join(root, backup));
			await removeAddon(root, "cloudflare-api");
			const removed = await projectTree(root);
			expect(removed["apps/server/src/worker.ts"]).toBeUndefined();
			expect(removed["apps/server/wrangler.jsonc"]).toBeUndefined();

			for (const path of [
				routes,
				"apps/server/src/index.ts",
				"apps/server/package.json",
				"README.md",
				"pnpm-workspace.yaml",
				".gitignore",
			])
				expect(removed[path], path).toBe(before[path]);
		});
	});

	it("registers RPC routes after a Worker project with custom routes returns to Node", async () => {
		await withScenarioWorkspace("cloudflare-rpc", async (workspace) => {
			await createProject(workspace, cloudflareApiConfig);
			const root = workspace.projectRoot;
			const app = join(root, "apps/server/src/app.ts");
			const custom = 'app.get("/custom", (c) => c.text("shared"));';
			const original = await readFile(app, "utf8");
			await writeFile(
				app,
				original.replace('app.get("/",', `${custom}\napp.get("/",`),
			);

			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);
			await updateProject(root);
			await removeAddon(root, "cloudflare-api");
			await addAddon(root, "trpc");

			const routes = await readFile(app, "utf8");
			expect(routes).toContain(custom);
			expect(routes).toContain(
				'import { trpcRoutes } from "./routes/trpc.js";',
			);

			expect(routes).toContain('app.route("/", trpcRoutes);');
		});
	});

	it("protects ignored Worker secrets inside nested backup directories", async () => {
		await withScenarioWorkspace("cloudflare-backup", async (workspace) => {
			await seedProject(workspace, cloudflareApiConfig);
			const root = workspace.projectRoot;
			await expectRun(workspace, "git", ["init", "-q"]);

			await mkdir(join(root, ".backup/server"), { recursive: true });
			const backup = ".backup/server/.dev.vars";
			await writeFile(join(root, backup), "");
			await expectRun(workspace, "git", ["check-ignore", backup]);

			const before = await projectTree(root);
			await expect(removeAddon(root, "cloudflare-api")).rejects.toThrow(backup);
			expect(await projectTree(root)).toEqual(before);
			await expectRun(workspace, "git", ["check-ignore", backup]);

			const outside = join(workspace.workspaceRoot, "outside");
			await rename(join(root, ".backup"), outside);
			await symlink(outside, join(root, ".backup"), "dir");
			await removeAddon(root, "cloudflare-api");
			expect(await readFile(join(outside, "server/.dev.vars"), "utf8")).toBe(
				"",
			);
		});
	});

	it.each([
		"wrangler.json",
		"wrangler.jsonc",
		"wrangler.toml",
		"src/worker.ts",
	])("protects an existing %s on add", async (file) => {
		await withScenarioWorkspace("cloudflare-collision", async (workspace) => {
			await seedProject(workspace, { ...cloudflareApiConfig, addons: [] });
			const root = workspace.projectRoot;
			await writeFile(join(root, "apps/server", file), "custom\n");
			const before = await projectTree(root);

			await expect(addAddon(root, "cloudflare-api")).rejects.toThrow(file);
			expect(await projectTree(root)).toEqual(before);
		});
	});

	it("rejects a project pinned below Wrangler's Node minimum", async () => {
		await withScenarioWorkspace("cloudflare-node", async (workspace) => {
			await seedProject(workspace, { ...cloudflareApiConfig, addons: [] });
			const root = workspace.projectRoot;
			await writeFile(join(root, ".nvmrc"), "v22.18.0\n");

			const before = await projectTree(root);
			await expect(addAddon(root, "cloudflare-api")).rejects.toThrow("22.19.0");
			expect(await projectTree(root)).toEqual(before);
		});
	});

	it.each(["v22.19.0", "v24.0", "v24", "24"])(
		"accepts a supported Node pin (%s)",
		async (pin) => {
			await withScenarioWorkspace("cloudflare-pin", async (workspace) => {
				await seedProject(workspace, { ...cloudflareApiConfig, addons: [] });
				const root = workspace.projectRoot;
				await writeFile(join(root, ".nvmrc"), `${pin}\n`);
				if (pin.startsWith("v")) await addAddon(root, "cloudflare-api");
				else await runForge(root, ["add", "cloudflare-api", "--keep-user"]);

				expect(await readFile(join(root, ".nvmrc"), "utf8")).toBe(`${pin}\n`);
			});
		},
	);

	it("checks the current Hono directory and keeps local secrets ignored", async () => {
		await withScenarioWorkspace("cloudflare-moved", async (workspace) => {
			await seedProject(workspace, { ...cloudflareApiConfig, addons: [] });
			const root = workspace.projectRoot;
			await renameModuleRoot(root, "apps/server", "apps/api");
			await updateProject(root);

			const config = join(root, "apps/api/wrangler.toml");
			await writeFile(config, 'name = "mine"\n');
			const before = await projectTree(root);
			await expect(addAddon(root, "cloudflare-api")).rejects.toThrow(
				"apps/api/wrangler.toml",
			);

			expect(await projectTree(root)).toEqual(before);

			await rm(config);
			await addAddon(root, "cloudflare-api");
			expect(await readFile(join(root, "README.md"), "utf8")).toContain(
				"apps/api/src/app.ts",
			);

			await expectRun(workspace, "git", ["init", "-q"]);
			await writeFile(join(root, "apps/api/.dev.vars.local"), "");
			await expectRun(workspace, "git", [
				"check-ignore",
				"apps/api/.dev.vars.local",
			]);

			const installed = await projectTree(root);
			await expect(removeAddon(root, "cloudflare-api")).rejects.toThrow(
				".dev.vars.local",
			);

			expect(await projectTree(root)).toEqual(installed);
		});
	});

	it("keeps a user pin and refuses to remove an edited config", async () => {
		await withScenarioWorkspace("cloudflare-edits", async (workspace) => {
			await seedProject(workspace, cloudflareApiConfig);
			const root = workspace.projectRoot;
			const manifest = join(root, "apps/server/package.json");
			const pkg = await readJson<{ devDependencies: Record<string, string> }>(
				manifest,
			);

			pkg.devDependencies.wrangler = "4.170.0";
			await writeJson(manifest, pkg);
			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);
			await updateProject(root);
			expect(await readJson(manifest)).toMatchObject({
				devDependencies: { wrangler: "4.170.0" },
			});

			await writeJson(join(root, "apps/server/wrangler.jsonc"), {
				name: "mine",
			});

			const before = await projectTree(root);
			await expect(removeAddon(root, "cloudflare-api")).rejects.toThrow(
				"wrangler.jsonc",
			);

			expect(await projectTree(root)).toEqual(before);
		});
	});

	it.each(["redis-cache", "docker-api", "railway-api", "worker", "vercel-web"])(
		"refuses to add %s to a Worker project without writes",
		async (id) => {
			await withScenarioWorkspace("cloudflare-late", async (workspace) => {
				await seedProject(workspace, cloudflareApiConfig);
				const root = workspace.projectRoot;
				const before = await projectTree(root);
				await expect(addAddon(root, id)).rejects.toThrow("cloudflare-api");
				expect(await projectTree(root)).toEqual(before);
			});
		},
	);

	it.each([
		["pnpm", { packageManager: "npm" }],
		["Hono", { backend: "express" }],
		["TanStack Router", { web: "nextjs" }],
		["admin", { webApps: [{ name: "admin", framework: "nextjs" }] }],
		["expo", { platforms: ["web", "mobile"], mobile: "expo" }],
		["sqlite", { database: "sqlite", orm: "drizzle" }],
		[
			"better-auth",
			{ database: "postgresql", orm: "drizzle", authentication: "better-auth" },
		],
		["trpc", { rpc: "trpc" }],
		["orpc", { rpc: "orpc" }],
		["resend", { emailProvider: "resend" }],
		...["redis-cache", "worker", "docker-api", "vercel-web"].map(
			(id): [string, Record<string, unknown>] => [
				id,
				{ addons: ["cloudflare-api", id] },
			],
		),
	])(
		"refuses incompatible choices before writing (%s)",
		async (reason, overrides) => {
			await withScenarioWorkspace("cloudflare-refusal", async (workspace) => {
				await expect(
					createProject(workspace, { ...cloudflareApiConfig, ...overrides }),
				).rejects.toThrow(new RegExp(`cloudflare-api.*${reason}`));

				expect(await projectTree(workspace.projectRoot)).toEqual({});
			});
		},
	);
});
