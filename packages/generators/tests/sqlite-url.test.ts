import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ormRecipes } from "../src/orm/templates";
import { templates } from "../src/template";

type Resolver = (url: string) => string;

let scratch: string;
let sqliteFile: Resolver;
let sqliteUrl: Resolver;

function exported(module: unknown, name: string): Resolver {
	const value =
		typeof module === "object" && module !== null
			? Reflect.get(module, name)
			: undefined;

	if (typeof value !== "function")
		throw new Error(`Missing Export: ${name} in the sqlite template`);

	return (url) => String(value(url));
}

beforeEach(async () => {
	scratch = await mkdtemp(join(tmpdir(), "forge-sqlite-url-"));

	const path = join(scratch, "sqlite.mjs");
	await writeFile(
		path,
		stripTypeScriptTypes(templates.render(ormRecipes["sqlite.ts"], {})),
	);

	const module: unknown = await import(pathToFileURL(path).href);
	sqliteFile = exported(module, "sqliteFile");
	sqliteUrl = exported(module, "sqliteUrl");
});

afterEach(async () => {
	vi.restoreAllMocks();
	await rm(scratch, { force: true, recursive: true });
});

async function workingIn(lockfile: string | undefined, name = "project") {
	const root = join(scratch, name);
	const app = join(root, "apps/web");

	await mkdir(app, { recursive: true });
	if (lockfile !== undefined) await writeFile(join(root, lockfile), "");

	vi.spyOn(process, "cwd").mockReturnValue(app);
	return root;
}

describe("generated sqlite resolver", () => {
	it.each(["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"])(
		"resolves a relative path against the root holding %s",
		async (lockfile) => {
			const root = await workingIn(lockfile);
			const file = join(root, "data/app.db");

			expect(sqliteFile("file:./data/app.db")).toBe(`file:${file}`);
			expect(sqliteUrl("file:./data/app.db")).toBe(`file:${file}`);
			expect(existsSync(join(root, "data"))).toBe(true);
		},
	);

	it.each([
		["FILE:./local.db", "local.db"],
		["file::memory:backup.db", ":memory:backup.db"],
		...(process.platform === "win32" ? [] : [["D:local.db", "D:local.db"]]),
	])("treats %s as the repository file %s", async (url, name) => {
		const root = await workingIn("pnpm-lock.yaml");
		expect(sqliteFile(url)).toBe(`file:${join(root, name)}`);
	});

	it("escapes the characters libsql would decode or cut", async () => {
		const root = await workingIn("pnpm-lock.yaml", "release#1 50%");

		expect(sqliteFile("file:./local.db")).toBe(
			`file:${join(root, "local.db")}`,
		);

		expect(sqliteUrl("file:./local.db")).toBe(
			`file:${join(scratch, "release%231 50%25", "local.db")}`,
		);
	});

	it("refuses a relative path that leaves the repository", async () => {
		await workingIn("pnpm-lock.yaml");

		expect(() => sqliteUrl("file:../../local.db")).toThrow(
			"DATABASE_URL points outside the repository",
		);
	});

	it("leaves absolute, in-memory, remote and unset values alone", async () => {
		await workingIn("pnpm-lock.yaml");

		for (const url of [
			"file:/srv/my%20app.db",
			"file::memory:",
			"file::memory:?cache=shared",
			"libsql://localhost:8080",
			"",
		]) {
			expect(sqliteFile(url)).toBe(url);
			expect(sqliteUrl(url)).toBe(url);
		}
	});

	it("refuses a relative path when no repository root is found", async () => {
		await workingIn(undefined);

		expect(() => sqliteUrl("file:./local.db")).toThrow(
			"no repository root was found",
		);
	});
});
