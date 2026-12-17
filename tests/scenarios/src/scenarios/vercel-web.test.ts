import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Manifest } from "@ryuugg/core";
import { validate } from "jsonschema";
import { describe, expect, it } from "vitest";
import { vercelApps } from "../smoke-configs";
import {
	addAddon,
	commitFixture,
	createProject,
	expectRun,
	pathExists,
	projectTree,
	readJson,
	removeAddon,
	runForge,
	seedProject,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const source = "https://openapi.vercel.sh/vercel.json";
const sha256 =
	"689d72a84b28ee5d488ce4ff8d0c206709de3bc95ff5ab0de99515f95bee77bb";

const plain = { web: "nextjs", backend: "self", packageManager: "pnpm" };

describe("vercel-web", () => {
	it.each(vercelApps)(
		"configures only apps/$name for Vercel",
		async ({ name, config }) => {
			await withScenarioWorkspace("vercel", async (workspace) => {
				await createProject(workspace, config);
				const root = workspace.projectRoot;
				const files = Object.keys(await projectTree(root));
				const path = `apps/${name}/vercel.json`;
				expect(
					files.filter((file) =>
						/(^|\/)vercel\.json$|(^|\/)\.vercel(\/|$)/.test(file),
					),
				).toEqual([path]);

				const fixture = await readFile(
					new URL("../fixtures/vercel.json.fixture", import.meta.url),
				);

				expect(createHash("sha256").update(fixture).digest("hex")).toBe(sha256);

				const settings = await readJson<unknown>(join(root, path));
				expect(
					validate(settings, JSON.parse(fixture.toString())).errors,
				).toEqual([]);

				expect(settings).toEqual({
					$schema: source,
					framework: "nextjs",
					installCommand: "pnpm --recursive install --frozen-lockfile",
					buildCommand: "pnpm run build",
				});

				const readme = await readFile(join(root, "README.md"), "utf8");
				const section = readme.split("## Vercel")[1]?.split("\n## ")[0];
				expect(section).not.toMatch(/AUTH_GOOGLE_|AUTH_APPLE_|POLAR_/);

				for (const setting of [
					"Root Directory",
					`apps/${name}`,
					"outside the root directory",
					"pnpm --recursive install --frozen-lockfile",
					"pnpm run build",
					...("authentication" in config
						? [
								"AUTH_SECRET",
								"APP_ORIGIN",
								"DATABASE_URL",
								"DATABASE_DIRECT_URL",
								"check:production",
							]
						: ["no environment variables"]),
				])
					expect(section).toContain(setting);
			});
		},
	);

	it("separates social sign-in and Polar settings from required deployment settings", async () => {
		await withScenarioWorkspace("vercel-features", async (workspace) => {
			await createProject(workspace, {
				...plain,
				addons: ["vercel-web"],
				authentication: "better-auth",
				orm: "drizzle",
				database: "postgresql",
				authMethods: ["google", "apple"],
				authPlugins: ["polar"],
			});

			const readme = await readFile(
				join(workspace.projectRoot, "README.md"),
				"utf8",
			);

			const section = readme.split("## Vercel")[1]?.split("\n## ")[0];
			const [required, optional = ""] =
				section?.split("**Optional features**") ?? [];

			expect(required).toContain("AUTH_SECRET");
			expect(required).not.toMatch(/AUTH_GOOGLE_|AUTH_APPLE_|POLAR_/);

			for (const setting of [
				"AUTH_GOOGLE_CLIENT_ID",
				"AUTH_GOOGLE_CLIENT_SECRET",
				"AUTH_APPLE_CLIENT_ID",
				"AUTH_APPLE_CLIENT_SECRET",
				"POLAR_ACCESS_TOKEN",
				"POLAR_WEBHOOK_SECRET",
				"POLAR_SERVER",
			])
				expect(optional).toContain(setting);
		});
	});

	it("takes repeated addon flags and fills in PostgreSQL defaults", async () => {
		await withScenarioWorkspace(
			"vercel-flags",
			async ({ workspaceRoot, projectRoot }) => {
				await runForge(workspaceRoot, [
					"create",
					"--yes",
					"--name",
					"project",
					"--web",
					"nextjs",
					"--backend",
					"self",
					"--rpc",
					"none",
					"--database",
					"postgresql",
					"--addon",
					"production-check",
					"--addon",
					"vercel-web",
					"--no-install",
					"--no-git",
				]);

				expect(
					await pathExists(join(projectRoot, "apps/web/vercel.json")),
				).toBe(true);

				expect(
					await pathExists(join(projectRoot, "scripts/check-production.mjs")),
				).toBe(true);
			},
		);
	});

	it("refuses a worker before create writes any project files", async () => {
		await withScenarioWorkspace("vercel-worker", async (workspace) => {
			await expect(
				createProject(workspace, {
					...plain,
					addons: ["worker", "vercel-web"],
				}),
			).rejects.toThrow(/vercel-web.*worker/);

			expect(await projectTree(workspace.projectRoot)).toEqual({});
		});
	});

	it("protects a custom file before add", async () => {
		await withScenarioWorkspace("vercel-custom", async (workspace) => {
			const root = workspace.projectRoot;
			await seedProject(workspace, plain);
			const path = join(root, "apps/web/vercel.json");
			expect(await pathExists(path)).toBe(false);
			expect(await readFile(join(root, "README.md"), "utf8")).not.toContain(
				"## Vercel",
			);

			await writeJson(path, { buildCommand: "custom" });
			const before = await projectTree(root);
			await expect(addAddon(root, "vercel-web")).rejects.toThrow(
				/apps\/web\/vercel.json/,
			);

			expect(await projectTree(root)).toEqual(before);
		});
	});

	it("preserves an edited config on removal", async () => {
		await withScenarioWorkspace("vercel-edited", async (workspace) => {
			const root = workspace.projectRoot;
			await seedProject(workspace, { ...plain, addons: ["vercel-web"] });
			await writeJson(join(root, "apps/web/vercel.json"), {
				buildCommand: "custom",
			});

			const before = await projectTree(root);
			await expect(removeAddon(root, "vercel-web")).rejects.toThrow(
				"apps/web/vercel.json",
			);

			expect(await projectTree(root)).toEqual(before);
		});
	});

	it("follows the primary app through updates, rename and removal", async () => {
		await withScenarioWorkspace("vercel-rename", async (workspace) => {
			const root = workspace.projectRoot;
			await seedProject(workspace, plain);
			await addAddon(root, "vercel-web");
			const original = join(root, "apps/web/vercel.json");
			const settings = await readFile(original, "utf8");

			await expectRun(workspace, "git", ["init", "-q"]);
			await commitFixture(workspace);

			const manifest = await readJson<Manifest>(
				join(root, ".forge/manifest.json"),
			);

			await writeJson(join(root, ".forge/manifest.json"), {
				...manifest,
				config: { ...manifest.config, webName: "shop" },
			});

			await updateProject(root);
			const renamed = join(root, "apps/shop/vercel.json");
			expect(await pathExists(original)).toBe(false);
			expect(await readFile(renamed, "utf8")).toBe(settings);

			const readme = join(root, "README.md");
			expect(await readFile(readme, "utf8")).toContain("apps/shop");

			await commitFixture(workspace);
			const updated = await projectTree(root);
			await updateProject(root);
			expect(await projectTree(root)).toEqual(updated);

			await removeAddon(root, "vercel-web");
			expect(await pathExists(renamed)).toBe(false);
			expect(await readFile(readme, "utf8")).not.toContain("## Vercel");
		});
	});

	it.each([
		["hono", { backend: "hono" }],
		["WorkOS", { authentication: "workos" }],
		["worker", { addons: ["worker"] }],
		[
			"SQLite",
			{ database: "sqlite", orm: "drizzle", authentication: "better-auth" },
		],
		["admin", { webApps: [{ name: "admin", framework: "nextjs" }] }],
		["You selected npm.", { packageManager: "npm" }],
		["tanstack-start", { web: "tanstack-start" }],
		["trpc", { rpc: "trpc" }],
		["expo", { platforms: ["web", "mobile"], mobile: "expo" }],
		[
			"Prisma",
			{ database: "postgresql", orm: "prisma", authentication: "better-auth" },
		],
		["no auth", { database: "postgresql", orm: "drizzle" }],
	])("refuses %s without changing the project", async (choice, overrides) => {
		await withScenarioWorkspace("vercel-refusal", async (workspace) => {
			await seedProject(workspace, { ...plain, ...overrides });
			const root = workspace.projectRoot;
			const before = await projectTree(root);
			await expect(addAddon(root, "vercel-web")).rejects.toThrow(choice);
			expect(await projectTree(root)).toEqual(before);
		});
	});
});
