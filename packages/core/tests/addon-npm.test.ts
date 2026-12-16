import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { unpackAddon } from "../src/addon-archive";
import { readNpmAddon } from "../src/addon-npm";

const identity = { name: "@acme/guide", version: "1.0.0" };
const source = "npm:@acme/guide@1.0.0";
const registry = "https://registry.npmjs.org";
const tarball = `${registry}/@acme/guide/-/guide-1.0.0.tgz`;

function entry(name: string, value: object, prefix = "") {
	const content = Buffer.from(JSON.stringify(value));
	const header = Buffer.alloc(512);

	header.write(prefix ? name : `package/${name}`);
	header.write(content.length.toString(8).padStart(11, "0"), 124);
	header.write("0", 156);
	header.write("ustar\0", 257);
	header.write(prefix, 345);

	header.fill(32, 148, 156);
	const checksum = header.reduce((sum, byte) => sum + byte, 0);
	header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148);

	return Buffer.concat([header, content, Buffer.alloc(512 - content.length)]);
}

const manifest = entry("package.json", identity);
const descriptor = entry("forge-addon.json", {
	...identity,
	schemaVersion: 1,
	files: { "guide.md": "Hello" },
});

const end = Buffer.alloc(1024);

afterEach(() => {
	vi.restoreAllMocks();
});

it("escapes the scope separator only in the metadata URL", async () => {
	const archive = gzipSync(Buffer.concat([manifest, descriptor, end]));
	const integrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
	const fetch = vi
		.spyOn(globalThis, "fetch")
		.mockRejectedValue(new Error("Unexpected registry request"))
		.mockResolvedValueOnce(
			Response.json({ ...identity, dist: { tarball, integrity } }),
		)
		.mockResolvedValueOnce(new Response(archive));

	const addon = await Effect.runPromise(readNpmAddon(source));
	expect(addon.record).toMatchObject({ ...identity, origin: "npm" });
	expect(fetch.mock.calls.map(([url]) => url)).toEqual([
		`${registry}/@acme%2fguide/1.0.0`,
		tarball,
	]);
});

it.each(["@acme/guide/extra", "@acme/guide%2fextra"])(
	"refuses extra path components in %s before fetching",
	async (name) => {
		const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error());

		await expect(
			Effect.runPromise(readNpmAddon(`npm:${name}@1.0.0`)),
		).rejects.toThrow("Pin a scoped npm addon");

		expect(fetch).not.toHaveBeenCalled();
	},
);

it("accepts long USTAR paths split across the prefix and name fields", async () => {
	const extra = entry("guide.json", {}, `package/${"a".repeat(147)}`);
	const archive = gzipSync(Buffer.concat([manifest, descriptor, extra, end]));
	await expect(
		Effect.runPromise(unpackAddon(archive, source)),
	).resolves.toBeDefined();
});

it.each([
	["package/../other", "extra.json"],
	["package", "../extra.json"],
	["package", "forge-addon.json"],
	["other", "package/extra.json"],
])("validates the full USTAR path %s/%s", async (prefix, name) => {
	const extra = entry(name, {}, prefix);
	const archive = gzipSync(Buffer.concat([manifest, descriptor, extra, end]));

	await expect(Effect.runPromise(unpackAddon(archive, source))).rejects.toThrow(
		`Invalid archive entry "${prefix}/${name}"`,
	);
});

it("checks the header checksum and zero padding even after the descriptor", async () => {
	for (const offset of [100, manifest.length - 1]) {
		const damaged = Buffer.from(manifest);
		damaged[offset] = 48;
		const archive = gzipSync(Buffer.concat([descriptor, damaged, end]));

		await expect(
			Effect.runPromise(unpackAddon(archive, source)),
		).rejects.toThrow(/archive/);
	}
});

it.each([
	["a short terminator", end.subarray(0, 512)],
	["an entry after the terminator", Buffer.concat([end, manifest, end])],
])("refuses an archive with %s", async (_, tail) => {
	const archive = gzipSync(Buffer.concat([descriptor, manifest, tail]));

	await expect(Effect.runPromise(unpackAddon(archive, source))).rejects.toThrow(
		"valid npm archive",
	);
});
