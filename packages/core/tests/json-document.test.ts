import { describe, expect, it } from "vitest";
import {
	BYTE_ORDER_MARK,
	editJsonDocument,
	type JsonDialect,
	jsonDialect,
	parseJsonDocument,
} from "../src/merge/json-document";

function parse(text: string, dialect: JsonDialect = "jsonc") {
	const document = parseJsonDocument(text, dialect);
	if (document === undefined) throw new Error(`Unparsed: ${text}`);
	return document;
}

function edit(text: string, target: Record<string, unknown>, compact = true) {
	const output = editJsonDocument(parse(text), target, compact);
	const reparsed = parseJsonDocument(output, "jsonc");

	expect(reparsed?.value).toEqual(target);

	return output;
}

describe("json dialect", () => {
	it("reads package.json strictly and every other managed JSON file as jsonc", () => {
		expect(jsonDialect("apps/web/package.json")).toBe("json");
		expect(jsonDialect("turbo.json")).toBe("jsonc");
		expect(jsonDialect(".vscode/settings.json")).toBe("jsonc");
	});
});

describe("parse json document", () => {
	it("reads comments and trailing commas in jsonc", () => {
		const document = parse(
			`{\n  // tasks\n  "a": [1, 2,],\n  /* b */ "b": { "c": true, },\n}\n`,
		);

		expect(document.value).toEqual({ a: [1, 2], b: { c: true } });
		expect(document.comments).toBe(2);
		expect(parse('{ "a": 1, }').comments).toBe(0);
	});

	it("refuses comments, trailing commas and a byte order mark the reader left behind in strict json", () => {
		expect(
			parseJsonDocument(`${BYTE_ORDER_MARK}{ "a": 1 }`, "json"),
		).toBeUndefined();

		expect(parseJsonDocument('{ "a": 1 // c\n}', "json")).toBeUndefined();
		expect(parseJsonDocument('{ "a": 1, }', "json")).toBeUndefined();
		expect(parseJsonDocument('{ "a": [1,] }', "json")).toBeUndefined();
	});

	it("rejects an unterminated string of escaped quotes in linear time", () => {
		const text = `{"a":"${'\\"'.repeat(200_000)}`;
		const started = performance.now();
		expect(parseJsonDocument(text, "json")).toBeUndefined();
		expect(performance.now() - started).toBeLessThan(1_000);
	});

	it("refuses broken documents and non-object roots", () => {
		for (const text of [
			"",
			"[]",
			'{ "a": 1 } x',
			'{ "a" 1 }',
			'{ "a": 1 "b": 2 }',
			'{ "a": "\\q" }',
			'{ "a": 01 }',
			"{ /* open",
		])
			expect(parseJsonDocument(text, "jsonc")).toBeUndefined();
	});

	it("keeps the last duplicate key and own __proto__ keys like JSON.parse", () => {
		const text = '{ "a": 1, "a": 2, "__proto__": { "x": 1 } }';
		expect(parse(text).value).toEqual(JSON.parse(text));
	});
});

describe("edit json document", () => {
	it("returns the same bytes when only key order or formatting differs", () => {
		const text = '{\n    "b": 2,\n    "a": { "x": [1, 2] }\n}\n';
		expect(edit(text, { a: { x: [1, 2] }, b: 2 })).toBe(text);
	});

	it("keeps comments and untouched formatting while adding a nested key", () => {
		const text = [
			"{",
			"  // keep this comment",
			'  "tasks": {',
			'    "build": {',
			'      "dependsOn": ["^build"]',
			"    },",
			'    "lint": { "cache": false } // inline note',
			"  }",
			"}",
			"",
		].join("\n");

		expect(
			edit(text, {
				tasks: {
					build: { dependsOn: ["^build"] },
					lint: { cache: false },
					"worker#deploy": { cache: false, dependsOn: ["build"] },
				},
			}),
		).toBe(
			[
				"{",
				"  // keep this comment",
				'  "tasks": {',
				'    "build": {',
				'      "dependsOn": ["^build"]',
				"    },",
				'    "lint": { "cache": false }, // inline note',
				'    "worker#deploy": { "cache": false, "dependsOn": ["build"] }',
				"  }",
				"}",
				"",
			].join("\n"),
		);
	});

	it("inserts new keys after their nearest preceding key in target order", () => {
		const text = '{\n  "a": 1,\n  "c": 3\n}\n';
		expect(edit(text, { a: 1, b: 2, c: 3, d: 4 })).toBe(
			'{\n  "a": 1,\n  "b": 2,\n  "c": 3,\n  "d": 4\n}\n',
		);

		expect(edit(text, { z: 0, a: 1, c: 3 })).toBe(
			'{\n  "z": 0,\n  "a": 1,\n  "c": 3\n}\n',
		);
	});

	it("follows the document's indent unit, line ending and trailing comma style", () => {
		const text = '{\r\n\t"a": 1,\r\n}\r\n';
		expect(edit(text, { a: 1, b: { c: [1, 2, 3] } }, false)).toBe(
			'{\r\n\t"a": 1,\r\n\t"b": {\r\n\t\t"c": [\r\n\t\t\t1,\r\n\t\t\t2,\r\n\t\t\t3\r\n\t\t]\r\n\t},\r\n}\r\n',
		);
	});

	it("removes members on their own lines and fixes the comma before a removed last member", () => {
		const text = '{\n  "a": 1,\n  // about b\n  "b": 2,\n  "c": 3\n}\n';
		expect(edit(text, { a: 1, c: 3 })).toBe(
			'{\n  "a": 1,\n  // about b\n  "c": 3\n}\n',
		);

		expect(edit(text, { a: 1, b: 2 })).toBe(
			'{\n  "a": 1,\n  // about b\n  "b": 2\n}\n',
		);

		expect(edit(text, { b: 2 })).toBe('{\n  // about b\n  "b": 2\n}\n');
	});

	it("edits single line objects inline", () => {
		expect(edit('{ "a": { "x": 1, "y": 2 } }', { a: { x: 1 } })).toBe(
			'{ "a": { "x": 1 } }',
		);

		expect(edit('{ "a": { "x": 1, "y": 2 } }', { a: { y: 2 } })).toBe(
			'{ "a": { "y": 2 } }',
		);

		expect(edit('{ "a": { "x": 1 } }', { a: { x: 1, y: [2] } })).toBe(
			'{ "a": { "x": 1, "y": [2] } }',
		);

		expect(edit('{ "a": { "x": 1 } }', { a: { w: 0, x: 1 } })).toBe(
			'{ "a": { "w": 0, "x": 1 } }',
		);
	});

	it("replaces changed scalars and arrays in place", () => {
		const text = '{\n  "a": "old", // why\n  "b": [1,\n    2]\n}\n';
		expect(edit(text, { a: "new", b: [1, 2, 3] })).toBe(
			'{\n  "a": "new", // why\n  "b": [1,\n    2,\n    3]\n}\n',
		);
	});

	it("rewrites an object whose every member changed key, in Forge's format", () => {
		expect(edit('{\n  "a": {}\n}\n', { a: { b: 1 } }, false)).toBe(
			'{\n  "a": {\n    "b": 1\n  }\n}\n',
		);

		expect(edit('{\n  "a": { "x": 1 }\n}\n', { a: {} })).toBe(
			'{\n  "a": {}\n}\n',
		);

		expect(edit("{}\n", { a: 1 })).toBe('{ "a": 1 }\n');
	});

	it("handles several adds and removals in one object", () => {
		const text = '{\n  "a": 1,\n  "b": 2,\n  "c": 3,\n  "d": 4\n}\n';
		expect(edit(text, { a: 1, x: 9, c: 3, y: 8 })).toBe(
			'{\n  "a": 1,\n  "x": 9,\n  "c": 3,\n  "y": 8\n}\n',
		);

		expect(edit(text, { b: 2, c: 3 })).toBe('{\n  "b": 2,\n  "c": 3\n}\n');
	});

	it("splices array items when the order holds and keeps their comments", () => {
		const text = [
			"{",
			'  "recommendations": [',
			'    "a", // first',
			'    "b"',
			"  ]",
			"}",
			"",
		].join("\n");

		expect(edit(text, { recommendations: ["a", "b", "c"] })).toBe(
			[
				"{",
				'  "recommendations": [',
				'    "a", // first',
				'    "b",',
				'    "c"',
				"  ]",
				"}",
				"",
			].join("\n"),
		);

		expect(edit(text, { recommendations: ["b"] })).toBe(
			'{\n  "recommendations": [\n    // first\n    "b"\n  ]\n}\n',
		);

		expect(edit('{ "a": [1, 2, 3] }', { a: [1, 3, 4] })).toBe(
			'{ "a": [1, 3, 4] }',
		);

		expect(edit('{ "a": [1, 2] }', { a: [2, 1] })).toBe('{ "a": [2, 1] }');
	});

	it("adds after a trailing line comment without swallowing the new member", () => {
		const text = '{\n  "a": 1 // note\n}\n';
		expect(edit(text, { a: 1, b: 2 })).toBe(
			'{\n  "a": 1, // note\n  "b": 2\n}\n',
		);

		const block = '{\n  "a": 1 /* note */\n}\n';
		expect(edit(block, { a: 1, b: 2 })).toBe(
			'{\n  "a": 1, /* note */\n  "b": 2\n}\n',
		);
	});

	it("keeps a missing final newline", () => {
		expect(edit('{\n  "a": 1\n}', { a: 2 })).toBe('{\n  "a": 2\n}');
	});

	it("keeps comments inside containers it fills or edits element by element", () => {
		expect(edit('{"tasks":{/* keep */}}', { tasks: { build: {} } })).toBe(
			'{"tasks":{/* keep */ "build": {}}}',
		);

		expect(
			edit('{"rules":[{"name":"a",/* keep */"enabled":false}]}', {
				rules: [{ enabled: true, name: "a" }],
			}),
		).toBe('{"rules":[{"name":"a",/* keep */"enabled":true}]}');

		expect(edit('{\n  // only\n  "a": 1\n}\n', { b: 2 })).toBe(
			'{\n  "b": 2\n  // only\n}\n',
		);
	});

	it("reads comments ended by a lone carriage return and refuses runaway nesting", () => {
		expect(parse('{\r// note\r"a":1\r}').value).toEqual({ a: 1 });
		const deep = `{"a":${"[".repeat(20000)}0${"]".repeat(20000)}}`;
		expect(parseJsonDocument(deep, "json")).toBeUndefined();
	});

	it("inserts before the first inline entry with the entry's own spacing", () => {
		expect(edit('{ "a": ["x", "y"] }', { a: ["w", "x", "y"] })).toBe(
			'{ "a": ["w", "x", "y"] }',
		);

		expect(edit('{"a":{"x":1}}', { a: { w: 0, x: 1 } })).toBe(
			'{"a":{"w": 0, "x":1}}',
		);
	});

	it("measures the indent unit from the root members, not a header comment", () => {
		const text = '/*\n * header\n */\n{\n  "a": 1\n}\n';
		expect(edit(text, { a: 1, b: { c: 1 } }, false)).toBe(
			'/*\n * header\n */\n{\n  "a": 1,\n  "b": {\n    "c": 1\n  }\n}\n',
		);
	});

	it("keeps comments next to members it adds after or removes", () => {
		expect(edit('{"a":1/* note */}', { a: 1, b: 2 })).toBe(
			'{"a":1,/* note */ "b": 2}',
		);

		expect(edit('{\n  "managed": true // why\n}\n', {})).toBe(
			"{\n  // why\n}\n",
		);

		expect(edit('{\n  "a": 1 // keep\r}\n', { a: 1, b: 2 })).toBe(
			'{\n  "a": 1, // keep\n  "b": 2\r}\n',
		);
	});

	it("never reads inherited keys as surviving members", () => {
		expect(
			editJsonDocument(
				parse('{"dependencies":{"constructor":"1.0.0"} }', "json"),
				{ dependencies: {} },
				false,
			),
		).toBe('{"dependencies":{} }');
	});

	it("keeps the longest run of unchanged array items through a reorder", () => {
		const output = edit('{"a":[{/* keep */"id":"a"},{"id":"b"},{"id":"c"}]}', {
			a: ["c", "a", "b", "d"].map((id) => ({ id })),
		});

		expect(output).toContain('{/* keep */"id":"a"}');
	});

	it("keeps a multiline container's layout when every key changes", () => {
		expect(edit('{\n\t"old": 1\n}\n', { fresh: 2 })).toBe(
			'{\n\t"fresh": 2\n}\n',
		);
	});

	it("writes carriage return line endings into carriage return documents", () => {
		expect(edit('{\r  "a": 1\r}\r', { a: 1, b: 2 })).toBe(
			'{\r  "a": 1,\r  "b": 2\r}\r',
		);
	});

	it("appends to a large array without a full pairwise diff", () => {
		const items = Array.from({ length: 70_000 }, (_, index) => index);
		const output = edit(JSON.stringify({ items }), { items: [...items, -1] });
		expect(output.endsWith(",-1]}") || output.endsWith(", -1]}")).toBe(true);
	});

	it("rewrites a single line array that shares no item with its target", () => {
		expect(edit('{"a":[1,2]}', { a: [3] })).toBe('{"a":[3]}');
	});

	it("matches reordered large arrays within a bounded budget", () => {
		const items = Array.from({ length: 600 }, (_, index) => index);
		const reversed = [...items].reverse();
		const output = edit(JSON.stringify({ items }), {
			items: [...reversed, -1],
		});
		expect(parseJsonDocument(output, "json")?.value).toEqual({
			items: [...reversed, -1],
		});

		const fresh = Array.from({ length: 2_000 }, (_, index) => -index - 1);
		const started = performance.now();
		edit(
			JSON.stringify({ items: Array.from({ length: 2_000 }, (_, i) => i) }),
			{
				items: fresh,
			},
		);
		expect(performance.now() - started).toBeLessThan(2_000);
	});

	it("refuses to write a document that would not hold the target", () => {
		expect(() =>
			editJsonDocument(parse('{"a":[1]}'), { a: [1, undefined] }, true),
		).toThrow("JSON Edit Failed");
	});
});
