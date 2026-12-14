import { execFileSync } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { Schema } from "effect";

const values = Schema.Array(Schema.String);
const variant = Schema.Struct({
	type: Schema.String,
	pattern: Schema.optional(Schema.String),
	maxLength: Schema.optional(Schema.Number),
	enum: Schema.optional(values),
	allOf: Schema.optional(Schema.Array(Schema.Struct({ enum: values }))),
});

const field = Schema.Struct({
	...variant.fields,
	type: Schema.optional(Schema.String),
	description: Schema.optional(Schema.String),
	anyOf: Schema.optional(Schema.Array(variant)),
	items: Schema.optional(
		Schema.Struct({
			...variant.fields,
			properties: Schema.optional(Schema.Record(Schema.String, variant)),
			required: Schema.optional(values),
		}),
	),
});

const config = Schema.Struct({
	properties: Schema.Record(Schema.String, field),
});

const catalog = Schema.Struct({
	forgeListVersion: Schema.Literal(1),
	entries: Schema.Array(
		Schema.Struct({
			id: Schema.String,
			kind: Schema.String,
			name: Schema.String,
			summary: Schema.String,
			available: Schema.Boolean,
			slots: Schema.optional(values),
			frameworks: Schema.optional(values),
		}),
	),
});

interface Entry {
	label: string;
	description: string;
}

function helpSections(help: string) {
	const sections = new Map<string, Entry[]>();

	let entries: Entry[] = [];
	for (const raw of help.split("\n")) {
		const line = raw.replace(/^\s*│?\s*/, "").trimEnd();
		if (!line || line.startsWith("Usage:")) continue;
		if (line === "Examples") break;

		if (line === "Commands" || line.endsWith(" options")) {
			entries = [];
			sections.set(
				line
					.replace("forge ", "")
					.replace(" options", "")
					.replace("[create]", "create"),
				entries,
			);

			continue;
		}

		const [label, description] = line.split(/\s{2,}/);
		const previous = entries.at(-1);
		if (label && description) entries.push({ label, description });
		else if (previous) previous.description += ` ${line}`;
		else throw new Error(`Unexpected Help Line: ${line}`);
	}

	return sections;
}

function choices(input: typeof field.Type, enabled: boolean) {
	return (input.anyOf ?? [input.items ?? input]).flatMap((part) =>
		(part.enum ?? []).map((value) => ({
			value,
			available:
				enabled &&
				(part.allOf ?? []).every((group) => group.enum.includes(value)),
		})),
	);
}

export function readReference(bin: string) {
	function forge(...args: string[]) {
		return stripVTControlCharacters(
			execFileSync(process.execPath, [bin, ...args], { encoding: "utf8" }),
		).trim();
	}

	const version = forge("--version").match(/ v(\S+)$/)?.[1];
	const help = helpSections(forge("--help"));
	const commands = help.get("Commands");
	const globals = help.get("Global");
	if (!version || !commands?.length || !globals?.length)
		throw new Error("Incomplete CLI Reference: check version and help.");

	const { properties } = Schema.decodeUnknownSync(
		Schema.fromJsonString(config),
	)(forge("schema"));

	const { entries } = Schema.decodeUnknownSync(Schema.fromJsonString(catalog))(
		forge("list", "--json"),
	);

	const platforms = choices(properties.platforms ?? {}, true);
	const keys = Object.entries(properties).flatMap(([name, property]) => {
		const enabled =
			platforms.find((platform) => platform.value === name)?.available ?? true;

		const children = Object.entries(property.items?.properties ?? {}).map(
			([key, child]) => ({
				name: `${name}[].${key}`,
				type: child.type,
				pattern: child.pattern,
				maxLength: child.maxLength,
				description: property.items?.required?.includes(key)
					? "Required."
					: "Optional.",
				choices: choices(child, enabled),
				enabled,
			}),
		);

		return [
			{
				name,
				pattern: property.pattern,
				maxLength: property.maxLength,
				type:
					property.anyOf
						?.map((option) => option.type)
						.filter((type, i, types) => types.indexOf(type) === i)
						.join(" or ") ??
					property.type ??
					"",
				description: property.description ?? "",
				choices: choices(property, enabled),
				enabled,
			},
			...children,
		];
	});

	return {
		version,
		globals,
		keys,
		entries,
		commands: commands.map((command) => {
			const name = command.label.split(" ")[1]?.replace("[create]", "create");
			if (!name) throw new Error(`Invalid Command: ${command.label}`);
			return { ...command, name, flags: help.get(name) ?? [] };
		}),
	};
}

export type Reference = ReturnType<typeof readReference>;
