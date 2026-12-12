import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAst } from "rolldown/parseAst";
import { expect, it } from "vitest";

const source = join(import.meta.dirname, "../src");
function functionsIn(file: string) {
	const text = readFileSync(join(source, file), "utf8");
	const functions: { file: string; line: number; lines: number }[] = [];
	function visit(node: unknown): void {
		if (typeof node !== "object" || node === null) return;

		if (
			"type" in node &&
			typeof node.type === "string" &&
			node.type.includes("Function") &&
			"body" in node &&
			node.body &&
			"start" in node &&
			typeof node.start === "number" &&
			"end" in node &&
			typeof node.end === "number"
		) {
			const lines = text.slice(node.start, node.end).split("\n").length;
			const line = text.slice(0, node.start).split("\n").length;
			functions.push({ file, line, lines });
		}

		Object.values(node).forEach(visit);
	}

	visit(parseAst(text, { lang: "ts" }));
	return functions;
}

it("keeps each planner function within 150 lines", () => {
	const files = globSync(["planner.ts", "planner-*.ts", "planner/**/*.ts"], {
		cwd: source,
	});

	const functions = files.flatMap(functionsIn);
	expect(functions.some(({ file }) => file === "planner.ts")).toBe(true);
	expect(functions.filter(({ lines }) => lines > 150)).toEqual([]);
});
