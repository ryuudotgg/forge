import { dirname, resolve } from "node:path";
import { Effect, FileSystem } from "effect";
import {
	decodeAddon,
	descriptorLimit,
	type ImportRecord,
} from "./addon-descriptor";
import { ForgeError } from "./errors";
import { hashContentHex } from "./hash";

export function addonError(path: string, message: string) {
	return new ForgeError({ path, message: `${path}: ${message}` });
}

export function snapshotPath(record: ImportRecord) {
	return `.forge/addons/${record.sha256}.json`;
}

export const addonFile = Effect.fn("Addon.file")(function* (
	root: string,
	path: string,
	kind: "addon" | "state" = "addon",
) {
	const fs = yield* FileSystem.FileSystem;
	const absolute = resolve(root, path);
	const parents = [];
	for (
		let folder = dirname(absolute);
		folder !== dirname(folder) && folder !== resolve(root);
		folder = dirname(folder)
	)
		parents.push(folder);

	const inspect = (file: string) =>
		fs
			.lstat(file)
			.pipe(
				Effect.catchTag("PlatformError", (error) =>
					error.reason._tag === "NotFound"
						? Effect.undefined
						: Effect.fail(
								addonError(path, "Forge couldn't inspect this path."),
							),
				),
			);

	for (const folder of parents.reverse()) {
		const entry = yield* inspect(folder);
		if (!entry) return undefined;
		if (entry.type !== "Directory")
			return yield* addonError(
				path,
				"Use a path whose parent directories exist or can be created without following symlinks.",
			);
	}

	const info = yield* inspect(absolute);
	if (!info) return undefined;
	if (info.type !== "File")
		return yield* addonError(path, "Use a regular file without symlinks.");

	if (kind === "addon" && Number(info.size) > descriptorLimit)
		return yield* addonError(path, "Use a file of at most 256 KiB.");

	return absolute;
});

const addonBytes = Effect.fn("Addon.bytes")(function* (
	root: string,
	path: string,
	kind: "addon" | "state" = "addon",
) {
	const absolute = yield* addonFile(root, path, kind);
	if (!absolute) return undefined;

	const fs = yield* FileSystem.FileSystem;
	return yield* fs
		.readFile(absolute)
		.pipe(
			Effect.mapError(() => addonError(path, "Forge couldn't read this file.")),
		);
});

export const addonHash = Effect.fn("Addon.hash")(function* (
	root: string,
	path: string,
	kind: "addon" | "state" = "addon",
) {
	const bytes = yield* addonBytes(root, path, kind);
	if (!bytes) return undefined;

	const text = yield* Effect.try({
		try: () =>
			new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
		catch: () => addonError(path, "The file no longer contains UTF-8 text."),
	});

	return yield* hashContentHex(text, () =>
		addonError(path, "Forge couldn't hash this file."),
	);
});

export const readAddon = Effect.fn("Addon.read")(function* (
	root: string,
	path: string,
) {
	const bytes = yield* addonBytes(root, path);
	if (!bytes)
		return yield* addonError(path, "The addon descriptor is missing.");

	return yield* decodeAddon(bytes, path);
});

export const installedAddons = Effect.fn("Addon.installed")(function* (
	root: string,
	records: readonly ImportRecord[],
) {
	const addons = [];
	for (const record of records) {
		const path = snapshotPath(record);
		const addon = yield* readAddon(root, path);
		if (
			addon.record.sha256 !== record.sha256 ||
			addon.record.name !== record.name ||
			addon.record.version !== record.version
		)
			return yield* addonError(
				path,
				"The saved descriptor doesn't match the manifest.",
			);

		addons.push({ ...addon, record });
	}

	return addons;
});
