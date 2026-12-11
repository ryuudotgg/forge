import {
	cpSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineRecipe } from "@ryuugg/core";
import { afterEach, describe, expect, it } from "vitest";
import { backendRows } from "../src/registry/backends";
import { forgeRegistry } from "../src/registry/first-party";
import { firstPartyRecipes } from "../src/registry/templates";
import { templatesAt } from "../src/template";

const packagedTemplates = join(import.meta.dirname, "..", "templates");

const families = [
	{
		family: "frameworks",
		template: "frameworks/nextjs/next.config.ts",
		marker: "TRANSPILE_PACKAGES",
	},
	{
		family: "ORM",
		template: "orm/drizzle/packages/db/env.ts",
		marker: "ENV_SERVER",
	},
	{
		family: "email",
		template: "email/packages/email/src/messages.ts",
		marker: "PROPS",
	},
	{
		family: "auth",
		template: "auth/better-auth/packages/auth/src/index.drizzle.ts",
		marker: "APP_NAME",
	},
	{ family: "API", template: "api/trpc/rsc/server.ts", marker: "SLUG" },
	{ family: "UI", template: "ui/web/components.json", marker: "SHADCN_STYLE" },
];

const mutations = [
	{
		name: "a marker renamed in the template",
		edit: (text: string, marker: string) =>
			text.replaceAll(`__${marker}__`, `__${marker}_RENAMED__`),
		error: (template: string, marker: string) =>
			`Recipe Marker Undeclared: __${marker}_RENAMED__ in ${template}`,
	},
	{
		name: "a declared marker deleted from the template",
		edit: (text: string, marker: string) =>
			text.replaceAll(`__${marker}__`, "deleted"),
		error: (template: string, marker: string) =>
			`Recipe Marker Missing: __${marker}__ in ${template}`,
	},
	{
		name: "an undeclared marker added to the template",
		edit: (text: string) => `${text}__UNDECLARED_MARKER__\n`,
		error: (template: string) =>
			`Recipe Marker Undeclared: __UNDECLARED_MARKER__ in ${template}`,
	},
];

const copies: Array<string> = [];

afterEach(() => {
	for (const copy of copies.splice(0)) rmSync(copy, { recursive: true });
});

function editedCopy(template: string, edit: (text: string) => string) {
	const copy = mkdtempSync(join(tmpdir(), "forge-templates-"));
	copies.push(copy);
	cpSync(packagedTemplates, copy, { recursive: true });

	const path = join(copy, template);
	writeFileSync(path, edit(readFileSync(path, "utf-8")));
	return copy;
}

describe("template catalog build", () => {
	it("builds from an unedited copy of the templates", () => {
		expect(() =>
			forgeRegistry(
				backendRows,
				templatesAt(editedCopy("ui/web/components.json", (text) => text)),
			),
		).not.toThrow();
	});

	it("fails on an unclaimed template naming it", () => {
		const copy = editedCopy("ui/web/components.json", (text) => text);
		writeFileSync(join(copy, "ui/web/stray.ts"), "export {};\n");

		expect(() => forgeRegistry(backendRows, templatesAt(copy))).toThrow(
			"Recipe Template Unclaimed: ui/web/stray.ts",
		);
	});

	it("claims a declared dotfile and ignores Finder metadata beside it", () => {
		const copy = editedCopy("ui/web/components.json", (text) => text);
		writeFileSync(join(copy, "ui/web/.gitignore"), "node_modules\n");
		writeFileSync(join(copy, "ui/web/.DS_Store"), "");

		expect(
			templatesAt(copy).verify([
				...firstPartyRecipes,
				defineRecipe("ui/web/.gitignore"),
			]).recipes,
		).toHaveLength(firstPartyRecipes.length + 1);
	});

	for (const { family, template, marker } of families)
		for (const mutation of mutations)
			it(`fails on ${mutation.name} for ${family}, naming the template and the marker`, () => {
				const copy = editedCopy(template, (text) =>
					mutation.edit(text, marker),
				);

				expect(() => forgeRegistry(backendRows, templatesAt(copy))).toThrow(
					mutation.error(template, marker),
				);
			});
});
