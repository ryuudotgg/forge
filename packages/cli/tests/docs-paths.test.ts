import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const docs = [
	"CONTRIBUTING.md",
	"RELEASING.md",
	"SECURITY.md",
	...readdirSync(join(root, "contributing"))
		.filter((name) => name.endsWith(".md"))
		.map((name) => `contributing/${name}`),
];

const indexed = execFileSync("git", ["ls-files", "-z"], {
	cwd: root,
	encoding: "utf-8",
})
	.split("\0")
	.filter((path) => path !== "");

const tracked = indexed.filter((path) => existsSync(join(root, path)));

const topLevel = new Set(
	indexed.flatMap((path) => {
		const [first, ...rest] = path.split("/");
		return rest.length > 0 && first !== undefined ? [first] : [];
	}),
);

function pattern(path: string): RegExp {
	const segments = path
		.replace(/\/$/, "")
		.split("/")
		.map((segment) =>
			segment === "*"
				? "[^/]+"
				: segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
		);

	return new RegExp(`^${segments.join("/")}(/|$)`);
}

function missingPaths(markdown: string): ReadonlyArray<string> {
	const words = Array.from(markdown.matchAll(/`([^`\n]+)`/g), (match) =>
		(match[1] ?? "").split(/\s+/),
	).flat();

	return words.filter((word) => {
		const [first, ...rest] = word.split("/");
		if (first === undefined || rest.length === 0 || !topLevel.has(first))
			return false;

		const named = pattern(word);
		return !tracked.some((path) => named.test(path));
	});
}

describe("the contributor docs", () => {
	it.each(docs)("name only paths that exist in %s", (doc) => {
		expect(missingPaths(readFileSync(join(root, doc), "utf-8"))).toEqual([]);
	});

	it("catch a path that does not exist", () => {
		expect(
			missingPaths("Run `node tooling/temper/report.ts` from `packages/*`."),
		).toEqual(["tooling/temper/report.ts"]);
	});
});
