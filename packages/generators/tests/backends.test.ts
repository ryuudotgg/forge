import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { announcedBackends } from "../src/config";
import { defineStandaloneBackend } from "../src/frameworks/standalone-backend";
import { frameworkRecipes } from "../src/frameworks/templates";
import { standaloneBackendInPlay } from "../src/origins";
import { backendRows, standaloneBackendsOf } from "../src/registry/backends";

const standaloneBackendIds = standaloneBackendsOf(backendRows).map(
	(backend) => backend.framework.id,
);

import { forgeRegistry } from "../src/registry/first-party";
import { templates } from "../src/template";
import { plannedProject } from "./planner-harness";

const sourceRoot = join(import.meta.dirname, "../src");
async function sourceModules(): Promise<ReadonlyArray<string>> {
	const entries = await readdir(sourceRoot, {
		recursive: true,
		withFileTypes: true,
	});

	return entries
		.filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
		.map((entry) => relative(sourceRoot, join(entry.parentPath, entry.name)));
}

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

describe("standaloneBackendInPlay", () => {
	it("returns the configured standalone backend id", () => {
		expect(standaloneBackendInPlay({ backend: "hono" })).toBe("hono");
		expect(standaloneBackendInPlay({ backend: "fastify" })).toBe("fastify");
		expect(standaloneBackendInPlay({ backend: "express" })).toBe("express");
	});

	it("returns undefined for the same app and announced backends", () => {
		expect(standaloneBackendInPlay({ backend: "self" })).toBeUndefined();
		expect(standaloneBackendInPlay({ backend: "convex" })).toBeUndefined();
		expect(standaloneBackendInPlay({ backend: undefined })).toBeUndefined();
	});
});

describe("standalone backend registration", () => {
	it("announces exactly the backends the rows announce", () => {
		const announcedRows = backendRows.flatMap((row) =>
			row._tag === "Announced" ? [row.id] : [],
		);

		expect(Object.keys(announcedBackends).sort()).toEqual(announcedRows.sort());
		expect(
			[...standaloneBackendIds].filter((id) =>
				Object.hasOwn(announcedBackends, id),
			),
		).toEqual([]);
	});

	it("lists the standalone backends in one module", async () => {
		const cellModules = [...standaloneBackendIds].map(
			(id) => `frameworks/${id}/index`,
		);

		const quotedIds = new RegExp(
			`(?<!dep\\()(?<!name: )"(${[...standaloneBackendIds].join("|")})"`,
			"g",
		);

		const listing: string[] = [];
		for (const module of await sourceModules()) {
			const source = await readFile(join(sourceRoot, module), "utf8");
			const importedCells = cellModules.filter((cell) =>
				source.includes(`${cell.slice(0, -"/index".length)}"`),
			);

			const namedIds = new Set(
				[...source.matchAll(quotedIds)].map((match) => match[1]),
			);

			if (importedCells.length > 1 || namedIds.size > 1) listing.push(module);
		}

		expect(listing).toEqual(["registry/backends.ts"]);
	});

	it("finds a backend registered once in the catalog, the choices and a project", async () => {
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
