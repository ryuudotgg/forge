import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import {
	type ContributedDependency,
	resolveWorkspaceDependencies,
	type WorkspaceCatalogEntry,
	type WorkspaceDependencyInputs,
} from "../src/catalog";

function contributed(
	definitionId: string,
	name: string,
	version: string,
): ContributedDependency {
	return {
		definitionId,
		dependency: { catalog: "tooling", name, type: "devDependencies", version },
	};
}

function inline(name: string, version: string): ContributedDependency {
	return {
		definitionId: "root",
		dependency: { name, type: "devDependencies", version },
	};
}

function resolve(inputs: Partial<WorkspaceDependencyInputs>) {
	return Effect.runPromise(
		resolveWorkspaceDependencies({
			contributed: [],
			mode: "flat",
			previousCatalog: [],
			userReferenced: new Set(),
			keepPrevious: false,
			...inputs,
		}),
	);
}

const previous: ReadonlyArray<WorkspaceCatalogEntry> = [
	{ catalog: "", name: "superjson", version: "^2.2.5" },
	{ catalog: "", name: "vitest", version: "^5.0.0" },
];

describe("resolveWorkspaceDependencies", () => {
	it("catalogs only contributed dependencies with a catalog", async () => {
		const workspace = await resolve({
			contributed: [
				contributed("root", "turbo", "^2.9.18"),
				inline("@acme/tsconfig", "workspace:*"),
			],
		});

		expect(workspace.catalog).toEqual([
			{ catalog: "", name: "turbo", version: "^2.9.18" },
		]);

		expect([...workspace.referenced].sort()).toEqual([
			"@acme/tsconfig",
			"turbo",
		]);
	});

	it.each([
		["flat", [{ catalog: "", name: "turbo", version: "^2.9.18" }]],
		["scoped", [{ catalog: "tooling", name: "turbo", version: "^2.9.18" }]],
		["none", []],
	] as const)("places entries for the %s mode", async (mode, catalog) => {
		const workspace = await resolve({
			contributed: [contributed("root", "turbo", "^2.9.18")],
			mode,
		});

		expect(workspace.catalog).toEqual(catalog);
	});

	it("keeps an entry Forge wrote while a user package still names it", async () => {
		const workspace = await resolve({
			previousCatalog: previous,
			userReferenced: new Set(["superjson"]),
		});

		expect(workspace.catalog).toEqual([
			{ catalog: "", name: "superjson", version: "^2.2.5" },
		]);

		expect(workspace.referenced.has("superjson")).toBe(true);
	});

	it("keeps every previous entry without approving its builds when the scan was incomplete", async () => {
		const workspace = await resolve({
			previousCatalog: [
				...previous,
				{ catalog: "", name: "prisma", version: "^7.8.0" },
			],
			keepPrevious: true,
		});

		expect(workspace.catalog.map((entry) => entry.name)).toEqual([
			"prisma",
			"superjson",
			"vitest",
		]);

		expect(workspace.referenced.has("prisma")).toBe(false);
	});

	it("keeps a default catalog entry a user package needs after a switch to scoped", async () => {
		const workspace = await resolve({
			contributed: [contributed("vitest", "vitest", "^5.0.0")],
			mode: "scoped",
			previousCatalog: previous,
			userReferenced: new Set(["vitest"]),
		});

		expect(workspace.catalog).toEqual([
			{ catalog: "", name: "vitest", version: "^5.0.0" },
			{ catalog: "tooling", name: "vitest", version: "^5.0.0" },
		]);
	});

	it("refuses one package placed in two catalogs at the same version", async () => {
		const exit = await Effect.runPromiseExit(
			resolveWorkspaceDependencies({
				contributed: [
					contributed("hono", "zod", "^4.3.6"),
					{
						definitionId: "extra",
						dependency: {
							catalog: "validation",
							name: "zod",
							type: "dependencies",
							version: "^4.3.6",
						},
					},
				],
				mode: "scoped",
				previousCatalog: [],
				userReferenced: new Set(),
				keepPrevious: false,
			}),
		);

		expect(String(exit)).toContain(
			"Two addons place zod in different catalogs: hono puts it ^4.3.6 in catalog tooling and extra puts it ^4.3.6 in catalog validation.",
		);
	});

	it("names both definitions when one package arrives at two versions", async () => {
		const exit = await Effect.runPromiseExit(
			resolveWorkspaceDependencies({
				contributed: [
					contributed("hono", "zod", "^4.3.6"),
					contributed("better-auth", "zod", "^3.0.0"),
				],
				mode: "none",
				previousCatalog: [],
				userReferenced: new Set(),
				keepPrevious: false,
			}),
		);

		expect(Exit.isFailure(exit)).toBe(true);
		expect(String(exit)).toContain(
			"Two addons ask for different versions of zod: hono wants ^4.3.6 and better-auth wants ^3.0.0.",
		);
	});
});
