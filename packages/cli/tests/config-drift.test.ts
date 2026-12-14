import { readFileSync } from "node:fs";
import {
	type AnyConfigField,
	createConfigJsonSchema,
	createFields,
	createKeys,
} from "@ryuugg/generators";
import { JsonSchema, Result, Schema, SchemaRepresentation } from "effect";
import { describe, expect, it, vi } from "vitest";
import { options } from "../src/cli";
import { printHelp } from "../src/utils/help";
import { listOr } from "../src/utils/list";

const listKeys = new Set([
	"platforms",
	"webApps",
	"authMethods",
	"authPlugins",
	"addons",
]);

function code(value: string) {
	return `\`${value}\``;
}

function keyTableValue(key: string, field: AnyConfigField): string {
	const choices = field.choices;
	const offered =
		choices === undefined
			? []
			: choices.ids.filter((id) => choices.available(id)).map(code);

	const words = field.none === "word" ? [...offered, code("none")] : offered;
	const sentences = [field.description];
	if (words.length > 0)
		sentences.push(
			listKeys.has(key)
				? `A list of ${listOr.format(words)}.`
				: `Takes ${listOr.format(words)}.`,
		);

	if (field.none === "empty") sentences.push("An empty list leaves it out.");

	return sentences.join(" ");
}

function expectedKeyTable(): string {
	return [
		"| Key | Value |",
		"| --- | --- |",
		...createKeys.map(
			(key) => `| ${code(key)} | ${keyTableValue(key, createFields[key])} |`,
		),
	].join("\n");
}

function readmeKeyTable(): string | undefined {
	const readme = readFileSync(
		new URL("../../../README.md", import.meta.url),
		"utf-8",
	);

	const section = readme.split("### Non-interactive\n")[1]?.split("\n## ")[0];
	const table = section
		?.split("\n\n")
		.find((block) => /^\| Key +\| Value +\|/.test(block));

	return table
		?.trim()
		.replace(/ +\|/g, " |")
		.replace(/^\| -{3,} \| -{3,} \|$/m, "| --- | --- |");
}

const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
function helpText(): string {
	let output = "";
	const write = vi
		.spyOn(process.stdout, "write")
		.mockImplementation((chunk) => {
			output += String(chunk);
			return true;
		});

	try {
		printHelp();
		return output.replace(ansiPattern, "");
	} finally {
		write.mockRestore();
	}
}

describe("the create config schema", () => {
	it("writes the README key table", () => {
		expect(readmeKeyTable()).toBe(expectedKeyTable());
	});

	it("gives forge schema one property per key that takes exactly the offered choices", () => {
		const document = createConfigJsonSchema();
		const properties = new Map(Object.entries(document.properties ?? {}));
		expect([...properties.keys()]).toEqual(["$schema", ...createKeys]);

		const validator = Schema.make<Schema.Codec<unknown>>(
			SchemaRepresentation.fromJsonSchemaDocument(
				JsonSchema.fromSchemaDraft2020_12(document),
				{ patterns: "apply" },
			).ast,
		);

		const accepts = (config: unknown) =>
			Result.isSuccess(
				Schema.decodeUnknownResult(validator)(config, {
					onExcessProperty: "error",
				}),
			);

		for (const key of createKeys) {
			const field: AnyConfigField = createFields[key];
			expect(properties.get(key)).toMatchObject({
				description: field.description,
			});

			const { choices } = field;
			if (choices === undefined) continue;

			const wrap = (id: string) => ({ [key]: listKeys.has(key) ? [id] : id });
			for (const id of choices.ids)
				expect(accepts(wrap(id)), `${key} ${id}`).toBe(choices.available(id));

			expect(accepts({ [key]: "none" }), `${key} none`).toBe(
				field.none === "word" ||
					(!listKeys.has(key) && choices.ids.includes("none")),
			);
		}
	});

	it("gives forge create one flag per field that names one", () => {
		const flagged = createKeys.flatMap((key) => {
			const { flag } = createFields[key];
			return flag === undefined ? [] : [flag.name];
		});

		expect(
			Object.keys(options).filter(
				(flag) => options[flag]?.configKey !== undefined,
			),
		).toEqual(flagged);

		for (const key of createKeys) {
			const { flag, choices } = createFields[key];
			if (flag === undefined) continue;

			expect(options[flag.name]).toMatchObject({ configKey: key });

			if (flag.negated !== true)
				expect(options[flag.name]?.choices).toBe(choices);
		}
	});

	it("lists every choice of each flag in the help", () => {
		const help = helpText();
		for (const key of createKeys) {
			const { flag, choices, none } = createFields[key];
			if (flag === undefined || choices === undefined || flag.negated) continue;

			const labels = [
				...choices.ids.map((id) =>
					choices.available(id)
						? choices.label(id)
						: `${choices.label(id)} (soon)`,
				),
				...(none === "word" ? ["None"] : []),
			];

			expect(help).toContain(labels.join(" · "));
		}
	});
});
