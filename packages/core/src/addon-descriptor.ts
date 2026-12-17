import { Effect, Schema } from "effect";
import { ForgeError } from "./errors";
import { hashContentHex } from "./hash";

export const descriptorLimit = 256 * 1024;
export const descriptorLimitLabel = `${descriptorLimit / 1024} KiB`;

const reserved = new Set([
	"node_modules",
	"package.json",
	"package-lock.json",
	"npm-shrinkwrap.json",
	"forge.json",
	"pnpm-lock.yaml",
	"yarn.lock",
	"bun.lock",
	"bun.lockb",
	"deno.lock",
]);

function safeComponent(part: string) {
	return (
		/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,254}$/.test(part) &&
		!part.endsWith(".") &&
		!reserved.has(part.toLowerCase()) &&
		!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
	);
}

export const addonIdentity = {
	name: Schema.String.check(
		Schema.makeFilter(
			(name) =>
				name.length <= 214 &&
				/^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/.test(name) &&
				name.slice(1).split("/").every(safeComponent),
			{ expected: "a lowercase scoped npm name" },
		),
	),
	version: Schema.String.check(
		Schema.isPattern(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/),
	),
};

export const ImportRecordSchema = Schema.Struct({
	...addonIdentity,
	origin: Schema.Literals(["local", "npm"]),
	sha256: Schema.String.check(
		Schema.makeFilter(
			(digest) => digest.length === 64 && /^[a-f0-9]+$/.test(digest),
		),
	),
});

export type ImportRecord = typeof ImportRecordSchema.Type;

const Descriptor = Schema.Struct({
	schemaVersion: Schema.Literal(1),
	...addonIdentity,
	files: Schema.Record(Schema.String, Schema.String),
});

export function addonRoot(name: string) {
	return `tooling/addons/${name.slice(1)}`;
}

function keyCount(raw: string) {
	let count = 0;
	for (const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"|:/g))
		if (token === ":") count++;

	return count;
}

export const decodeAddon = Effect.fn("Addon.decode")(function* (
	bytes: Uint8Array,
	path: string,
	origin: ImportRecord["origin"] = "local",
) {
	const invalid = (message: string) =>
		new ForgeError({ path, message: `${path}: ${message}` });

	if (bytes.length > descriptorLimit)
		return yield* invalid(`The descriptor exceeds ${descriptorLimitLabel}.`);

	const raw = yield* Effect.try({
		try: () =>
			new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
		catch: () => invalid("Use UTF-8 for the descriptor."),
	});

	if (raw.startsWith("\uFEFF"))
		return yield* invalid(
			"Save the JSON descriptor as UTF-8 without a byte order mark.",
		);

	const descriptor = yield* Schema.decodeEffect(
		Schema.fromJsonString(Descriptor),
	)(raw, { onExcessProperty: "error" }).pipe(
		Effect.mapError(() =>
			invalid(
				"Use schemaVersion 1, a lowercase scoped name, a stable version and a map of text files.",
			),
		),
	);

	const entries = Object.entries(descriptor.files);
	if (
		!entries.length ||
		keyCount(raw) !== Object.keys(Descriptor.fields).length + entries.length
	)
		return yield* invalid(
			"Provide at least one file and use each JSON key once.",
		);

	const paths = new Set(entries.map(([file]) => file.toLowerCase()));
	if (paths.size !== entries.length)
		return yield* invalid(
			"Use distinct file paths, even on a case-insensitive disk.",
		);

	const files = [];
	for (const [file, content] of entries) {
		const parts = file.split("/");
		if (
			file.length > 1024 ||
			!/\.(md|txt|json)$/.test(file) ||
			!parts.every(safeComponent) ||
			parts.some(
				(_, i) => i > 0 && paths.has(parts.slice(0, i).join("/").toLowerCase()),
			) ||
			/[\ud800-\udfff]/u.test(content)
		)
			return yield* invalid(
				`Use simple relative paths to UTF-8 .md, .txt or .json files. Check ${JSON.stringify(file)}.`,
			);

		files.push({ path: `${addonRoot(descriptor.name)}/${file}`, content });
	}

	const sha256 = yield* hashContentHex(raw, () =>
		invalid("Forge couldn't hash this descriptor."),
	);

	const record: ImportRecord = {
		name: descriptor.name,
		version: descriptor.version,
		origin,
		sha256,
	};

	return { record, raw, files };
});
