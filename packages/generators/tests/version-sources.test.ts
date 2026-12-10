import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { typesNodeRef, versions, versionsOf } from "../src/versions";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const tablePath = join(packageRoot, "src/versions.ts");

const versionLiteral =
	/["'`]([~^]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)["'`]|[\w/-]@([~^]?\d+\.\d+\.\d+)/g;

const tableNames = new Set<string>([
	...Object.values(versions).map((entry) => entry.name),
	typesNodeRef({}).name,
	"lightningcss",
	"effect",
]);

function sourceFiles(directory: string): ReadonlyArray<string> {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);
		return entry.isDirectory() ? sourceFiles(path) : [path];
	});
}

function namesTablePackage(object: string): boolean {
	return [...object.matchAll(/name:\s*["'`]([^"'`]+)["'`]/g)].some((match) =>
		tableNames.has(match[1] ?? ""),
	);
}

function strayVersions(path: string): ReadonlyArray<string> {
	const source = readFileSync(path, "utf-8");
	if (source.includes("\0")) return [];

	return [...source.matchAll(versionLiteral)].flatMap((match) => {
		const before = source.slice(0, match.index);
		const after = source.slice(match.index + match[0].length);
		const opening = before.slice(before.lastIndexOf("{"));
		const object = `${opening}${after.slice(0, after.indexOf("}"))}`;

		const versionField = /["']?version["']?\s*:\s*$/.test(before);
		const overridesSpread = opening.includes("...");
		if (versionField && !overridesSpread && !namesTablePackage(object))
			return [];

		const line = before.split("\n").length;
		return [`${relative(packageRoot, path)}:${line} ${match[0]}`];
	});
}

function scaffoldCatalog(): ReadonlyMap<string, string> {
	const workspace = readFileSync(
		new URL("../../../pnpm-workspace.yaml", import.meta.url),
		"utf-8",
	);

	const lines = workspace.split("\n");
	const start = lines.indexOf("  scaffold:");
	const block = lines.slice(start + 1);
	const end = block.findIndex(
		(line) =>
			line.trim() !== "" &&
			!line.trimStart().startsWith("#") &&
			!line.startsWith("    "),
	);

	return new Map(
		block.slice(0, end).flatMap((line) => {
			const match = /^\s+"?([^":]+)"?:\s*(\S+)(?:\s+#.*)?$/.exec(line);
			return match?.[1] === undefined || match[2] === undefined
				? []
				: [[match[1], match[2]]];
		}),
	);
}

describe("version sources", () => {
	it("writes scaffolded versions only in the version table", () => {
		const files = [
			...sourceFiles(join(packageRoot, "src")),
			...sourceFiles(join(packageRoot, "templates")),
		].filter((path) => path !== tablePath);

		expect(files.flatMap(strayVersions)).toEqual([]);
	});

	it("agrees with the repository scaffold catalog", () => {
		const scaffold = scaffoldCatalog();
		expect(scaffold.size).toBeGreaterThan(0);

		const disagreements = [...scaffold].flatMap(([name, version]) => {
			const table = versionsOf(name);
			return table.size === 0 || table.has(version)
				? []
				: [`${name} ${version} vs ${[...table].join(", ")}`];
		});

		expect(disagreements).toEqual([]);
	});
});
