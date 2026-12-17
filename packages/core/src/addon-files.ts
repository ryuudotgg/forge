import { dirname, resolve } from "node:path";
import { Effect, FileSystem, Option } from "effect";
import {
	decodeAddon,
	descriptorLimit,
	descriptorLimitLabel,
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

export const checkedFile = Effect.fn("Addon.checkedFile")(function* (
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
		return yield* addonError(
			path,
			`Use a file of at most ${descriptorLimitLabel}.`,
		);

	return { absolute, info };
});

export const addonFile = Effect.fn("Addon.file")(function* (
	root: string,
	path: string,
	kind: "addon" | "state" = "addon",
) {
	return (yield* checkedFile(root, path, kind))?.absolute;
});

export function sameFile(
	left: FileSystem.File.Info,
	right: FileSystem.File.Info,
) {
	const inode = Option.getOrUndefined(left.ino);
	return (
		inode !== undefined &&
		left.dev === right.dev &&
		Option.contains(right.ino, inode)
	);
}

export const openCheckedFile = Effect.fn("Addon.openCheckedFile")(function* (
	root: string,
	path: string,
	kind: "addon" | "state",
) {
	const before = yield* checkedFile(root, path, kind);
	if (!before) return undefined;

	const fs = yield* FileSystem.FileSystem;
	const handle = yield* fs.open(before.absolute);
	const opened = yield* handle.stat;
	const after = yield* checkedFile(root, path, kind);
	if (
		!after ||
		opened.type !== "File" ||
		[before.info, after.info].some(
			(info) => !sameFile(opened, info) || info.size !== opened.size,
		)
	)
		return yield* addonError(
			path,
			"The file changed while Forge was opening it.",
		);

	return { handle, size: Number(opened.size) };
});

export const addonBytes = Effect.fn("Addon.bytes")(
	function* (root: string, path: string, kind: "addon" | "state") {
		const file = yield* openCheckedFile(root, path, kind);
		if (!file) return undefined;

		const bytes = yield* Effect.try({
			try: () => new Uint8Array(file.size),
			catch: () => addonError(path, "This file is too large to read."),
		});

		const changed = addonError(
			path,
			"The file changed while Forge was reading it.",
		);

		let offset = 0;
		while (offset < file.size) {
			const count = yield* file.handle.read(bytes.subarray(offset));
			if (!count) return yield* changed;
			offset += count;
		}

		if (yield* file.handle.read(new Uint8Array(1))) return yield* changed;

		return bytes;
	},
	Effect.scoped,
	(effect, _root, path, _kind) =>
		effect.pipe(
			Effect.catchTag("PlatformError", () =>
				Effect.fail(addonError(path, "Forge couldn't read this file.")),
			),
		),
);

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
	const bytes = yield* addonBytes(root, path, "addon");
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
