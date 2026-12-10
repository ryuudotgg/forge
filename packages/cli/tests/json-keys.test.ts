import { readFile } from "node:fs/promises";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runInfo } from "../src/commands/info";
import { runList } from "../src/commands/list";

const BaseKeysSchema = Schema.fromJsonString(
	Schema.Struct({
		entries: Schema.Record(Schema.String, Schema.String),
		infoEnvelope: Schema.String,
		keySets: Schema.Record(Schema.String, Schema.String),
		listEnvelope: Schema.String,
	}),
);

const JsonObject = Schema.Record(Schema.String, Schema.Unknown);
const decodeJsonObject = Schema.decodeUnknownSync(
	Schema.fromJsonString(JsonObject),
);

const decodeJsonObjects = Schema.decodeUnknownSync(Schema.Array(JsonObject));
const decodeObject = Schema.decodeUnknownSync(JsonObject);

async function baseKeys() {
	const raw = await readFile(
		new URL("./fixtures/base-json-keys.json", import.meta.url),
		"utf-8",
	);

	return Schema.decodeUnknownSync(BaseKeysSchema)(raw);
}

async function printedJson(run: () => Promise<void>) {
	const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
	await run();

	const [output] = consoleLog.mock.calls.at(-1) ?? [];
	if (typeof output !== "string") throw new Error("Expected JSON output");

	return output;
}

function keySet(value: object) {
	return Object.keys(value).sort().join(",");
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("first party JSON key sets", () => {
	it("match the base build for every forge list --json entry", async () => {
		const base = await baseKeys();
		const output = await printedJson(() => runList(undefined, { json: true }));

		const envelope = decodeJsonObject(output);
		const entries = decodeJsonObjects(envelope.entries);

		const emitted = new Map(entries.map((entry) => [String(entry.id), entry]));
		expect(keySet(envelope)).toBe(base.listEnvelope);

		for (const entry of entries)
			expect(keySet(entry), String(entry.id)).toBe(
				base.keySets[String(entry.kind)],
			);

		for (const [id, kind] of Object.entries(base.entries))
			expect(keySet(emitted.get(id) ?? {}), id).toBe(base.keySets[kind]);
	});

	it("match the base build for forge info hono --json", async () => {
		const base = await baseKeys();
		const output = await printedJson(() => runInfo("hono", { json: true }));
		const envelope = decodeJsonObject(output);

		expect(keySet(envelope)).toBe(base.infoEnvelope);
		expect(keySet(decodeObject(envelope.entry))).toBe(base.keySets.framework);
	});
});
