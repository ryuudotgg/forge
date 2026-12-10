import { readFileSync } from "node:fs";
import { runtimes } from "@ryuugg/core";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { ForgeConfig } from "../src/config";
import {
	approvedBuilds,
	catalogGroupOf,
	catalogNames,
	catalogRef,
	versions,
} from "../src/versions";

describe("tool pins", () => {
	const toolKeys: ReadonlyArray<"biome" | "oxlint" | "oxfmt" | "typescript"> = [
		"biome",
		"oxlint",
		"oxfmt",
		"typescript",
	];

	it("uses digits and dots only for tool versions", () => {
		for (const key of toolKeys)
			expect(versions[key].version).toMatch(/^\d+(\.\d+)*$/);
	});

	it("keeps exact tool pins discoverable by Renovate", () => {
		const renovate = Schema.decodeUnknownSync(
			Schema.fromJsonString(
				Schema.Struct({
					customManagers: Schema.Array(
						Schema.Struct({
							managerFilePatterns: Schema.Array(Schema.String),
							matchStrings: Schema.Array(Schema.String),
						}),
					),
				}),
			),
		)(
			readFileSync(
				new URL("../../../.github/renovate.json", import.meta.url),
				"utf-8",
			),
		);

		const manager = renovate.customManagers.find(({ managerFilePatterns }) =>
			managerFilePatterns.some((pattern) =>
				new RegExp(pattern.slice(1, -1)).test(
					"packages/generators/src/versions.ts",
				),
			),
		);

		if (manager === undefined) throw new Error("Missing Versions Manager");

		const source = readFileSync(
			new URL("../src/versions.ts", import.meta.url),
			"utf-8",
		);

		const capturedVersions = new Map(
			manager.matchStrings.flatMap((pattern) =>
				Array.from(
					source.matchAll(new RegExp(pattern, "g")),
					(match): [string | undefined, string | undefined] => [
						match.groups?.depName,
						match.groups?.currentValue,
					],
				),
			),
		);

		for (const key of toolKeys)
			expect(capturedVersions.get(versions[key].name)).toBe(
				versions[key].version,
			);
	});
});

describe("version table", () => {
	it("keeps pinned package names unique", () => {
		const names = Object.values(versions).map((entry) => entry.name);
		expect(new Set(names).size).toBe(names.length);
	});

	it("finds the group of a pinned package by name", () => {
		expect(catalogGroupOf("next")).toBe("Framework");
		expect(catalogGroupOf("@types/node")).toBe("Types");
		expect(catalogGroupOf("left-pad")).toBeUndefined();
	});

	it("approves build scripts only for packages a project references", () => {
		expect(approvedBuilds(new Set(["next", "react"]))).toEqual([]);
		expect(approvedBuilds(new Set(["vite", "tsx", "lefthook"]))).toEqual([
			"esbuild",
			"lefthook",
		]);

		expect(approvedBuilds(new Set(["prisma"]))).toEqual([
			"@prisma/engines",
			"prisma",
		]);
	});

	it("names every approved build after a package with a build script", () => {
		const approved = Object.values(versions).flatMap((entry) =>
			"builds" in entry ? entry.builds : [],
		);

		expect(new Set(approved)).toEqual(
			new Set([
				"@prisma/engines",
				"better-sqlite3",
				"esbuild",
				"lefthook",
				"prisma",
			]),
		);
	});
});

describe("catalogRef", () => {
	it("keeps the passkey Better Auth pin aligned with its plugin", () => {
		const passkeyConfig: ForgeConfig = {
			authentication: "better-auth",
			authMethods: ["email-password", "passkey"],
			web: "nextjs",
		};

		expect(catalogRef("betterAuth", passkeyConfig).version).toBe(
			versions.betterAuthPasskey.version,
		);
	});

	function scaffoldCatalog() {
		const workspace = readFileSync(
			new URL("../../../pnpm-workspace.yaml", import.meta.url),
			"utf-8",
		);

		const scaffold = /^ {2}scaffold:\n((?: {4}[^\n]*\n|\n)*)/m.exec(
			workspace,
		)?.[1];

		if (scaffold === undefined) throw new Error("Missing Scaffold Catalog");

		return Object.fromEntries(
			Array.from(
				scaffold.matchAll(/^ {4}("[^"]+"|[\w@/.-]+): ([^\s]+)$/gm),
				([, name, version]) => [
					name?.replaceAll('"', ""),
					version?.replaceAll('"', ""),
				],
			),
		);
	}

	it("matches the repository scaffold catalog to the generated lint pins", () => {
		const entries = scaffoldCatalog();
		for (const tool of [versions.biome, versions.oxlint, versions.oxfmt])
			expect(entries[tool.name], tool.name).toBe(tool.version);
	});

	it("matches the repository scaffold catalog to the passkey pins", () => {
		const entries = scaffoldCatalog();

		expect(entries["better-auth"]).toBe(
			catalogRef("betterAuth", {
				authentication: "better-auth",
				authMethods: ["email-password", "passkey"],
				web: "nextjs",
			}).version,
		);

		expect(entries["@better-auth/passkey"]).toBe(
			versions.betterAuthPasskey.version,
		);
	});

	it("maps the key to its entry name, version and scoped catalog name", () => {
		const ref = catalogRef("next");

		expect(ref.name).toBe("next");
		expect(ref.version).toBe(versions.next.version);
		expect(ref.version).not.toBe(ref.name);
		expect(ref.catalog).toBe("framework");
		expect(catalogRef("zod").catalog).toBe("validation");
		expect(new Set(Object.values(catalogNames)).size).toBe(
			Object.values(catalogNames).length,
		);
	});
});

describe("Tailwind Vite", () => {
	it("pins the version verified against the official TanStack scaffold", () => {
		expect(versions.tailwindVite).toEqual({
			name: "@tailwindcss/vite",
			version: "^4.1.18",
			group: "Styling",
		});
	});
});

describe("typesNode", () => {
	it("tracks the current Node.js major within the supported range", () => {
		const match = versions.typesNode.version.match(/^\^(\d+)\.0\.0$/);

		expect(match).toBeTruthy();
		if (match === null) throw new Error("Expected a Node types version range");

		const major = Number(match[1]);

		expect(major).toBe(Number(process.versions.node.split(".")[0]));
		expect(major).toBeGreaterThanOrEqual(runtimes.node.minimumMajor);
	});
});
