import { Effect } from "effect";
import { expect, it } from "vitest";
import { decodeAddon } from "../src/addon-descriptor";

const descriptor = {
	schemaVersion: 1,
	name: "@acme/guide",
	version: "1.0.0",
	files: { "guide.md": "Hello" },
};

const decode = (raw: string) =>
	Effect.runPromise(decodeAddon(new TextEncoder().encode(raw), "addon.json"));

it("keeps the original UTF-8 source and resolves nested outputs", async () => {
	const raw = JSON.stringify(
		{ ...descriptor, files: { "docs/FAQ.md": "日本語" } },
		null,
		2,
	);

	expect(await decode(raw)).toMatchObject({
		raw,
		files: [
			{ path: "tooling/addons/acme/guide/docs/FAQ.md", content: "日本語" },
		],
	});
});

it.each([
	{ schemaVersion: 2 },
	{ name: "guide" },
	{ name: "@ACME/guide" },
	{ name: "@acme/.." },
	{ name: "@acme/node_modules" },
	{ version: "01.0.0" },
	{ version: "1.0.0-beta.1" },
	{ version: "^1.0.0" },
	{ files: {} },
	{ files: { "a.txt": false } },
	{ files: { "a.txt": "\ud800" } },
	{ scripts: {} },
	{ dependencies: {} },
	{ templates: [] },
	{ hooks: {} },
	{ files: { "Readme.md": "", "README.md": "" } },
	{ files: { "a.md": "", "a.md/b.txt": "" } },
])("refuses an invalid descriptor %j", async (fields) => {
	await expect(
		decode(JSON.stringify({ ...descriptor, ...fields })),
	).rejects.toThrow();
});

it.each([
	"../a.md",
	"/a.md",
	"a//b.md",
	"a\\b.md",
	"a/./b.md",
	".git/a.md",
	"a/.env.txt",
	"node_modules/a.txt",
	"a/PACKAGE.json",
	"package-lock.json",
	"npm-shrinkwrap.json",
	"forge.json",
	"run.js",
	"C:/out.md",
	"con.txt",
	"a./file.md",
])("refuses the reserved or ambiguous output %s", async (path) => {
	await expect(
		decode(JSON.stringify({ ...descriptor, files: { [path]: "" } })),
	).rejects.toThrow();
});

it("refuses duplicate JSON keys, malformed UTF-8 and oversized input", async () => {
	const raw = JSON.stringify(descriptor);
	await expect(
		decode(raw.replace('"guide.md"', '"guide.md":"lost","guide\\u002emd"')),
	).rejects.toThrow();

	await expect(
		decode(raw.replace('"name"', '"name":"@other/name","name"')),
	).rejects.toThrow();

	const bytes = new TextEncoder().encode(raw);
	bytes[raw.indexOf("Hello")] = 255;
	await expect(
		Effect.runPromise(decodeAddon(bytes, "addon.json")),
	).rejects.toThrow();

	await expect(decode(raw.padEnd(256 * 1024))).resolves.toBeDefined();
	await expect(decode(raw.padEnd(256 * 1024 + 1))).rejects.toThrow();
});
