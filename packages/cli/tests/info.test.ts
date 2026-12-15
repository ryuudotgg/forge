import type { CatalogEntry } from "@ryuugg/generators";
import { getCatalogEntry, listCatalogEntries } from "@ryuugg/generators";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	buildInfoEnvelope,
	buildInfoNotFoundMessage,
	buildInfoOutput,
	runInfo,
} from "../src/commands/info";
import { inDirectory, writeAdoptedProject } from "./discovery-fixtures";
import { withTempDir } from "./lifecycle-fixtures";

const promptMocks = vi.hoisted(() => ({
	logMessage: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
	log: {
		message: promptMocks.logMessage,
	},
}));

function requireEntry(id: string) {
	const entry = getCatalogEntry(id);
	if (entry === undefined) throw new Error(`Missing test catalog entry: ${id}`);
	return entry;
}

beforeEach(() => {
	promptMocks.logMessage.mockReset();
});

describe("forge info builders", () => {
	it("renders addon, framework, and template rows", () => {
		const addon = buildInfoOutput(requireEntry("trpc"));
		const framework = buildInfoOutput(requireEntry("nextjs"));
		const template = buildInfoOutput(requireEntry("nextjs/base"));
		const hosted = buildInfoOutput(requireEntry("workos"));

		expect(hosted).toContain("Frameworks:  nextjs");
		expect(hosted).toContain("Hosted sign-in");

		expect(addon).toContain("Category:        addon");
		expect(addon).toContain("Targets:         Single target");
		expect(addon).toContain(
			"Frameworks:      nextjs, react-router, tanstack-start, hono, elysia, fastify, and express",
		);

		expect(addon).toContain("Required slots:  trpc");
		expect(framework).toContain("Slots:");
		expect(template).toContain("Framework:  nextjs");
		expect(template).toContain("Version:    1");
	});

	it("renders the exact addon card", () => {
		expect(buildInfoOutput(requireEntry("trpc"))).toBe(
			[
				"tRPC trpc",
				"Add tRPC to an app target.",
				"Adds tRPC server and client surfaces to compatible Forge application targets.",
				[
					"Category:        addon",
					"Targets:         Single target",
					"Frameworks:      nextjs, react-router, tanstack-start, hono, elysia, fastify, and express",
					"Required slots:  trpc",
					"Keywords:        api, rpc, trpc, and typescript",
					"",
				].join("\n"),
			].join("\n\n"),
		);
	});

	it("renders capabilities and multiple targets", () => {
		const entry: CatalogEntry = {
			available: true,
			capabilities: ["alpha", "beta"],
			category: "tooling",
			description: "One summary.",
			experimental: false,
			hidden: false,
			id: "custom",
			keywords: [],
			kind: "addon",
			name: "Custom Addon",
			source: "first-party",
			summary: "One summary.",
			targetMode: "multiple",
		};

		expect(buildInfoOutput(entry)).toBe(
			[
				"Custom Addon custom",
				"One summary.",
				[
					"Category:      tooling",
					"Targets:       Multiple targets",
					"Capabilities:  alpha and beta",
					"",
				].join("\n"),
			].join("\n\n"),
		);
	});

	it("renders the exact announced-entry card", () => {
		expect(buildInfoOutput(requireEntry("authjs"))).toBe(
			`${[
				"Auth.js authjs",
				["Availability:  Auth.js isn't available yet."].join("\n"),
			].join("\n\n")}\n`,
		);
	});

	it("suggests a visible catalog entry for a misspelled id", () => {
		expect(buildInfoNotFoundMessage("drizle", listCatalogEntries())).toBe(
			'We couldn\'t find "drizle" in the catalog. Did you mean drizzle?',
		);
	});

	it("treats a hidden id as missing", () => {
		expect(buildInfoNotFoundMessage("root", listCatalogEntries())).toMatch(
			/^We couldn't find "root" in the catalog\./,
		);
	});

	it("builds the stable info JSON envelope", () => {
		expect(buildInfoEnvelope(requireEntry("drizzle"))).toMatchInlineSnapshot(`
			{
			  "entry": {
			    "available": true,
			    "capabilities": [],
			    "category": "orm",
			    "description": "Adds Drizzle ORM configuration, schema surfaces, and database tooling to a compatible app.",
			    "experimental": false,
			    "frameworks": [],
			    "id": "drizzle",
			    "keywords": [
			      "database",
			      "drizzle",
			      "orm",
			      "sql",
			    ],
			    "kind": "addon",
			    "name": "Drizzle",
			    "requiredSlots": [],
			    "source": "first-party",
			    "summary": "Add Drizzle ORM support.",
			    "targetMode": "single",
			  },
			  "forgeListVersion": 1,
			}
		`);
	});

	it("renders the exact catalog card for an adopted project", async () => {
		await withTempDir("info-adopted", async (directory) => {
			await writeAdoptedProject(directory);
			await inDirectory(directory, () => runInfo("drizzle", {}));

			expect(promptMocks.logMessage).toHaveBeenCalledWith(
				[
					"Drizzle drizzle",
					"Add Drizzle ORM support.",
					"Adds Drizzle ORM configuration, schema surfaces, and database tooling to a compatible app.",
					[
						"Category:  orm",
						"Targets:   Single target",
						"Keywords:  database, drizzle, orm, and sql",
						"",
					].join("\n"),
				].join("\n\n"),
			);
		});
	});

	it("writes exact human and JSON command output", async () => {
		await runInfo("nextjs/base", {});

		expect(promptMocks.logMessage).toHaveBeenCalledWith(
			[
				"Base nextjs/base",
				"Base Next.js template.",
				"A production-ready Next.js base template that composes cleanly with Forge addons.",
				[
					"Framework:  nextjs",
					"Version:    1",
					"Keywords:   base, next, starter, template, and web",
					"",
				].join("\n"),
			].join("\n\n"),
		);

		const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await runInfo("drizzle", { json: true });

			expect(consoleLog).toHaveBeenCalledWith(
				JSON.stringify(buildInfoEnvelope(requireEntry("drizzle")), null, "\t"),
			);

			expect(promptMocks.logMessage).toHaveBeenCalledTimes(1);
		} finally {
			consoleLog.mockRestore();
		}
	});

	it("reports missing and hidden ids as exact command errors", async () => {
		await expect(runInfo("missing", { json: true })).rejects.toThrow(
			new Error('We couldn\'t find "missing" in the catalog.'),
		);

		await expect(runInfo("root", { json: true })).rejects.toThrow(
			new Error('We couldn\'t find "root" in the catalog.'),
		);
	});
});
