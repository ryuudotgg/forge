import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	addonConfigBindings,
	builtins,
	findRemovalBlockers,
	listVisibleAddons,
	loadAddonDefinition,
	loadDefinitionRegistry,
	optionalAddons,
	resolveForgeConfig,
} from "../src";
import { defineStandaloneBackend } from "../src/frameworks/standalone-backend";
import { frameworkRecipes } from "../src/frameworks/templates";
import { backendRows } from "../src/registry/backends";
import { forgeRegistry } from "../src/registry/first-party";
import { templates } from "../src/template";
import { plannedDefinitionIds, plannedProject } from "./planner-harness";

describe("registry loader", () => {
	it("loads first-party definitions only", () => {
		const loaded = loadDefinitionRegistry();

		expect(loaded.registry).toBe(builtins);

		expect(loaded.registry.frameworks.map((entry) => entry.id)).toEqual(
			expect.arrayContaining(["nextjs", "react-router", "tanstack-start"]),
		);

		expect(loaded.registry.templates.map((entry) => entry.id)).toEqual(
			expect.arrayContaining([
				"nextjs/base",
				"react-router/base",
				"tanstack-start/base",
			]),
		);

		expect(loaded.registry.addons.map((entry) => entry.id)).toEqual(
			expect.arrayContaining(["root", "pnpm", "tailwind", "trpc", "oxc"]),
		);

		expect(
			loaded.catalog.every((entry) => entry.source === "first-party"),
		).toBe(true);
	});

	it("loads a first-party addon by id", () => {
		const loaded = loadAddonDefinition("tailwind");

		expect(loaded.addon.id).toBe("tailwind");
		expect(loaded.catalogEntry).toMatchObject({
			id: "tailwind",
			kind: "addon",
			name: "Tailwind CSS",
		});
	});

	it("resolves first-party definitions for a config", async () => {
		const resolved = await plannedDefinitionIds({
			name: "Acme",
			packageManager: "pnpm",
			path: ".",
			platforms: ["web"],
			runtime: "Node.js",
			slug: "acme",
			style: "tailwind",
			web: "nextjs",
		});

		expect(resolved).toEqual(
			expect.arrayContaining(["nextjs/base", "root", "pnpm", "tailwind"]),
		);
	});

	it("gates opt-in tooling addons on the addons selection", async () => {
		const baseConfig = {
			name: "Acme",
			packageManager: "pnpm",
			path: ".",
			platforms: ["web"],
			runtime: "Node.js",
			slug: "acme",
			web: "nextjs",
		} as const;

		const optInIds = [
			"commitlint",
			"github-ci",
			"lefthook",
			"shared",
			"vitest",
			"vscode",
		];

		const withoutIds = await plannedDefinitionIds(baseConfig);
		for (const id of optInIds) expect(withoutIds).not.toContain(id);

		const withIds = await plannedDefinitionIds({
			...baseConfig,
			addons: ["lefthook", "shared", "vitest"],
		});

		expect(withIds).toEqual(
			expect.arrayContaining(["lefthook", "shared", "vitest"]),
		);

		expect(withIds).not.toContain("vscode");
		expect(withIds).not.toContain("github-ci");
	});
});

describe("framework cells", () => {
	it.each([
		{
			builder: "defineStandaloneBackend",
			cells: ["express", "fastify", "hono"],
		},
		{
			builder: "defineViteWebFramework",
			cells: ["react-router", "tanstack-router", "tanstack-start"],
		},
	])(
		"builds each $builder cell through its shared builder",
		async ({ builder, cells }) => {
			for (const cell of cells) {
				const source = await readFile(
					join(import.meta.dirname, "../src/frameworks", cell, "index.ts"),
					"utf8",
				);

				expect(source, cell).toContain(`${builder}(`);
				expect(source, cell).not.toMatch(/define(Framework|Template)\(/);
			}
		},
	);

	it("finds a backend registered once in the catalog, the choices and a project", async () => {
		const fakeBackend = defineStandaloneBackend({
			id: "fake-server",
			name: "Fake Server",
			dependencies: [],
			devDependencies: [],
			routes: {
				symbols: { auth: "authRoutes", orpc: "orpcRoutes", trpc: "trpcRoutes" },
				mount: (symbol) => `mount(${symbol});\n`,
			},
			recipes: {
				app: frameworkRecipes["hono/src/app.ts"],
				index: frameworkRecipes["hono/src/index.ts"],
				env: frameworkRecipes["hono/env.ts"],
				tsdownConfig: frameworkRecipes["hono/tsdown.config.ts"],
			},
		});

		const registered = forgeRegistry([
			...backendRows,
			{ _tag: "Standalone", backend: fakeBackend },
		]);

		expect(registered.catalog).toContainEqual(
			expect.objectContaining({
				id: "fake-server",
				kind: "framework",
				category: "backend",
				available: true,
			}),
		);

		expect(registered.backends.availableIds).toContain("fake-server");
		expect(registered.backends.normalize("Fake Server")).toBe("fake-server");

		const plan = await plannedProject(
			{ slug: "acme", backend: "fake-server" },
			{},
			registered.registry,
		);

		expect(
			plan.writes.find((write) => write.path === "apps/server/src/app.ts")
				?.content,
		).toBe(
			templates.render(frameworkRecipes["hono/src/app.ts"], {
				AUTH_IMPORT: "",
				AUTH_ROUTE: "",
				TRPC_IMPORT: "",
				TRPC_ROUTE: "",
			}),
		);

		expect(
			plan.writes.find((write) => write.path === "apps/server/forge.json")
				?.content,
		).toContain('"fake-server/base"');

		expect(
			plan.writes.find(
				(write) => write.path === "tooling/tsconfig/fake-server.json",
			)?.content,
		).toContain('"display": "Fake Server"');
	});
});

describe("removal blockers", () => {
	it("ignores the removed addon in the installed-id scan", () => {
		expect(findRemovalBlockers("drizzle", {}, ["drizzle"], [])).toEqual({
			dependents: [],
			frameworks: [],
		});
	});

	it("falls back to a template's framework id in an explicit registry", () => {
		const template = builtins.templates.find(
			(entry) => entry.id === "nextjs/base",
		);

		if (template === undefined)
			throw new Error("Missing Template: nextjs/base");

		const registry = {
			...builtins,
			frameworks: [],
			templates: [{ ...template, framework: "@fixture/missing-framework" }],
		};

		const blockers = findRemovalBlockers(
			"root",
			{ web: "nextjs" },
			[],
			[{ id: "nextjs/base", version: 1 }],
			registry,
		);

		expect(blockers.frameworks).toEqual(["@fixture/missing-framework"]);
	});

	it("blocks removing the orm while better-auth depends on it", () => {
		const blockers = findRemovalBlockers(
			"drizzle",
			{ authentication: "better-auth", slug: "acme" },
			["better-auth", "trpc"],
			[],
		);

		expect(blockers.dependents.map((dependent) => dependent.id)).toEqual([
			"better-auth",
		]);

		expect(blockers.frameworks).toEqual([]);
	});

	it("allows removing better-auth while the orm stays installed", () => {
		const blockers = findRemovalBlockers(
			"better-auth",
			{ orm: "drizzle" },
			["drizzle", "trpc"],
			[],
		);

		expect(blockers).toEqual({ dependents: [], frameworks: [] });
	});

	it("allows removing the orm once nothing depends on it", () => {
		expect(
			findRemovalBlockers("drizzle", { slug: "acme" }, ["trpc"], []),
		).toEqual({ dependents: [], frameworks: [] });
	});

	it("unblocks a dependent when an active alternative remains", () => {
		const blockers = findRemovalBlockers(
			"drizzle",
			{ authentication: "better-auth", orm: "prisma" },
			["better-auth", "prisma"],
			[],
		);

		expect(blockers.dependents).toEqual([]);
	});

	it("still blocks when the alternative is installed but inactive", () => {
		const blockers = findRemovalBlockers(
			"drizzle",
			{ authentication: "better-auth" },
			["better-auth", "prisma"],
			[],
		);

		expect(blockers.dependents.map((dependent) => dependent.id)).toEqual([
			"better-auth",
		]);
	});

	it("blocks removing addons the active template depends on", () => {
		for (const addonId of ["typescript", "root"]) {
			const nextjsBlockers = findRemovalBlockers(
				addonId,
				{ web: "nextjs" },
				[],
				[{ id: "nextjs/base", version: 1 }],
			);

			expect(nextjsBlockers.frameworks, addonId).toEqual(["Next.js"]);

			const reactRouterBlockers = findRemovalBlockers(
				addonId,
				{ web: "react-router" },
				[],
				[{ id: "react-router/base", version: 1 }],
			);

			expect(reactRouterBlockers.frameworks, addonId).toEqual(["React Router"]);

			const tanstackBlockers = findRemovalBlockers(
				addonId,
				{ web: "tanstack-start" },
				[],
				[{ id: "tanstack-start/base", version: 1 }],
			);

			expect(tanstackBlockers.frameworks, addonId).toEqual(["TanStack Start"]);
		}

		const blockers = findRemovalBlockers(
			"drizzle",
			{ web: "nextjs" },
			[],
			[{ id: "nextjs/base", version: 1 }],
		);

		expect(blockers.frameworks).toEqual([]);
	});
});

describe("addon config bindings", () => {
	it("activates each bound addon through its own binding", () => {
		for (const [addonId, binding] of Object.entries(addonConfigBindings)) {
			const { addon } = loadAddonDefinition(addonId);
			expect(
				addon.when(resolveForgeConfig({ mobile: "expo", ...binding })),
				addonId,
			).toBe(true);

			expect(addon.when(resolveForgeConfig({})), addonId).toBe(false);
		}
	});

	it("covers every visible addon with a binding or guard", () => {
		const dependedOn = new Set(
			[...builtins.templates, ...builtins.addons].flatMap((definition) =>
				definition.dependencies
					.filter((dependency) => dependency.type === "addon")
					.map((dependency) => dependency.id),
			),
		);

		for (const entry of listVisibleAddons()) {
			const { addon } = loadAddonDefinition(entry.id);
			const covered =
				addonConfigBindings[addon.id] !== undefined ||
				optionalAddons.normalize(addon.id) !== undefined ||
				addon.category === "packageManager" ||
				dependedOn.has(addon.id) ||
				addon.when(resolveForgeConfig({}));

			expect(covered, addon.id).toBe(true);
		}
	});
});
