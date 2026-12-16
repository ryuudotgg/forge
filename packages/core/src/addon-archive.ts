import { gunzipSync } from "node:zlib";
import { Effect } from "effect";
import { descriptorLimit } from "./addon-descriptor";
import { addonError } from "./addon-files";

const block = 512;
const expandedLimit = 16 * 1024 * 1024;

function octal(field: Buffer) {
	const value = field
		.toString("latin1")
		.replace(/[\0 ]+$/, "")
		.trimStart();

	return /^[0-7]+$/.test(value) ? Number.parseInt(value, 8) : Number.NaN;
}

function regularFile(header: Buffer) {
	const checksum = header.reduce(
		(sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte),
		0,
	);

	if (
		checksum !== octal(header.subarray(148, 156)) ||
		header.toString("latin1", 257, 263) !== "ustar\0" ||
		(header[156] !== 48 && header[156] !== 0) ||
		header.subarray(157, 257).some(Boolean) ||
		header.subarray(345).some(Boolean)
	)
		return undefined;

	const path = header.toString("latin1", 0, 100).replace(/\0+$/, "");
	if (
		!/^package\/(?:[\w.@+-]+\/)*[\w.@+-]+$/.test(path) ||
		path.split("/").some((part) => part === "." || part === "..")
	)
		return undefined;

	return path;
}

export const unpackAddon = Effect.fn("Addon.unpack")(function* (
	archive: Buffer,
	source: string,
) {
	const invalid = addonError(
		source,
		"Use a valid npm archive with unique regular files under package/.",
	);

	const tar = yield* Effect.try({
		try: () => gunzipSync(archive, { maxOutputLength: expandedLimit }),
		catch: () =>
			addonError(source, "Use a gzip archive that expands to at most 16 MiB."),
	});

	const seen = new Set<string>();

	let descriptor: Buffer | undefined;
	let manifest: Buffer | undefined;
	let offset = 0;
	while (offset + block <= tar.length) {
		const header = tar.subarray(offset, offset + block);
		if (!header.some(Boolean)) break;

		const path = regularFile(header);
		const size = octal(header.subarray(124, 136));
		if (!path || seen.has(path.toLowerCase()) || !Number.isFinite(size)) {
			const entry = JSON.stringify(
				header
					.toString("latin1", 0, 100)
					.split("\0")[0]
					?.replace(/[^ -~]/g, "?"),
			);

			return yield* addonError(
				source,
				`Invalid archive entry ${entry}. Use unique regular files with short, simple paths under package/.`,
			);
		}

		seen.add(path.toLowerCase());
		offset += block;
		const end = offset + size;
		const padded = offset + Math.ceil(size / block) * block;
		if (padded > tar.length || tar.subarray(end, padded).some(Boolean))
			return yield* invalid;

		if (path === "package/forge-addon.json") {
			if (size > descriptorLimit)
				return yield* addonError(source, "The descriptor exceeds 256 KiB.");

			descriptor = tar.subarray(offset, end);
		}

		if (path === "package/package.json") manifest = tar.subarray(offset, end);

		offset = padded;
	}

	if (
		tar.length % block ||
		tar.length - offset < 2 * block ||
		tar.subarray(offset).some(Boolean)
	)
		return yield* invalid;

	if (!descriptor || !manifest)
		return yield* addonError(
			source,
			"Include package.json and forge-addon.json at the package root.",
		);

	return { descriptor, manifest };
});
