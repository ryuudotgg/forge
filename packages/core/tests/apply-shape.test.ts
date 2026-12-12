import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAst } from "rolldown/parseAst";
import { describe, expect, it } from "vitest";

const source = join(import.meta.dirname, "../src");
const files = [
	join(source, "apply.ts"),
	...readdirSync(join(source, "apply")).map((file) =>
		join(source, "apply", file),
	),
];

interface Located {
	readonly file: string;
	readonly line: number;
	readonly lines: number;
}

function isNode(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function functionsIn(file: string): ReadonlyArray<Located> {
	const text = readFileSync(file, "utf-8");
	const lineAt = (offset: number) => text.slice(0, offset).split("\n").length;
	const found: Array<Located> = [];
	const visit = (node: unknown): void => {
		if (Array.isArray(node)) {
			node.forEach(visit);
			return;
		}

		if (!isNode(node)) return;
		if (
			typeof node.type === "string" &&
			node.type.includes("Function") &&
			isNode(node.body) &&
			typeof node.start === "number" &&
			typeof node.end === "number"
		)
			found.push({
				file,
				line: lineAt(node.start),
				lines: lineAt(node.end) - lineAt(node.start) + 1,
			});

		Object.values(node).forEach(visit);
	};

	visit(parseAst(text, { lang: "ts" }));
	return found;
}

describe("the apply module", () => {
	it("has no function longer than 150 lines", () => {
		const functions = files.flatMap(functionsIn);
		expect(functions.length).toBeGreaterThan(100);

		const long = functions
			.filter((located) => located.lines > 150)
			.map(({ file, line, lines }) => `${file}:${line} spans ${lines} lines`);

		expect(long).toEqual([]);
	});

	it("names no special file outside its attributes", () => {
		const named = files
			.filter((file) => !file.endsWith("attributes.ts"))
			.filter((file) =>
				/"\.env"|"\.gitattributes"|"forge\.json"/.test(
					readFileSync(file, "utf-8"),
				),
			);

		expect(named).toEqual([]);
	});
});
