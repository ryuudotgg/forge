import { dirname, isAbsolute, resolve, sep } from "node:path";
import { Effect, FileSystem, Schema } from "effect";
import { MODULE_CONFIG_FILE, ModuleIdSchema } from "../config";
import { ForgeError } from "../errors";
import { hashContentHex } from "../hash";

export const ensureContained = Effect.fn("Apply.ensureContained")(function* (
	projectRoot: string,
	relativePath: string,
) {
	const fs = yield* FileSystem.FileSystem;
	const rootPath = resolve(projectRoot);
	const fullPath = resolve(rootPath, relativePath);
	if (
		isAbsolute(relativePath) ||
		(fullPath !== rootPath && !fullPath.startsWith(`${rootPath}${sep}`))
	)
		return yield* new ForgeError({
			path: relativePath,
			message: "Path Escapes Project Root",
		});

	const realRoot = yield* fs
		.realPath(rootPath)
		.pipe(Effect.orElseSucceed(() => null));

	if (realRoot === null) return fullPath;

	let ancestor = fullPath;
	while (ancestor !== rootPath) {
		const realAncestor = yield* fs
			.realPath(ancestor)
			.pipe(Effect.orElseSucceed(() => null));

		if (realAncestor !== null) {
			if (
				realAncestor === realRoot ||
				realAncestor.startsWith(`${realRoot}${sep}`)
			)
				return fullPath;

			return yield* new ForgeError({
				path: relativePath,
				message: "Path Escapes Project Root",
			});
		}

		ancestor = dirname(ancestor);
	}

	return fullPath;
});

export const hashContent = Effect.fn("Apply.hashContent")(function* (
	content: string,
) {
	return yield* hashContentHex(
		content,
		(cause) =>
			new ForgeError({
				path: "content",
				message: "Content Hash Failed",
				cause,
			}),
	);
});

export const readFile = Effect.fn("Apply.readFile")(function* (
	path: string,
	label: string,
) {
	const fs = yield* FileSystem.FileSystem;
	return yield* fs
		.readFileString(path)
		.pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({ path: label, message: "File Read Failed", cause }),
			),
		);
});

export const readText = Effect.fn("Apply.readText")(function* (
	path: string,
	label: string,
) {
	const fs = yield* FileSystem.FileSystem;
	const bytes = yield* fs
		.readFile(path)
		.pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({ path: label, message: "File Read Failed", cause }),
			),
		);

	return {
		bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
		content: new TextDecoder().decode(bytes),
	};
});

export const pathExists = Effect.fn("Apply.pathExists")(function* (
	path: string,
	label: string,
) {
	const fs = yield* FileSystem.FileSystem;
	return yield* fs
		.exists(path)
		.pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({ path: label, message: "File Read Failed", cause }),
			),
		);
});

export const currentHash = Effect.fn("Apply.currentHash")(function* (
	projectRoot: string,
	path: string,
) {
	const fullPath = yield* ensureContained(projectRoot, path);
	if (!(yield* pathExists(fullPath, path))) return undefined;

	const { content } = yield* readText(fullPath, path);
	return yield* hashContent(content);
});

export const holdsModule = (path: string, moduleId: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const info = yield* fs.stat(path);
		if (info.type !== "Directory") return false;

		const raw = yield* fs.readFileString(resolve(path, MODULE_CONFIG_FILE));
		const marker = yield* Schema.decodeEffect(
			Schema.fromJsonString(Schema.Struct({ id: ModuleIdSchema })),
		)(raw);

		return marker.id === moduleId;
	}).pipe(Effect.orElseSucceed(() => false));

export const validateExistingBases = Effect.fn("Apply.validateExistingBases")(
	function* (
		projectRoot: string,
		bases: ReadonlyMap<string, string>,
		previousBaseHashes: ReadonlySet<string>,
	) {
		const fs = yield* FileSystem.FileSystem;
		for (const hash of bases.keys()) {
			const baseRelative = `.forge/bases/${hash}`;
			const destination = yield* ensureContained(projectRoot, baseRelative);
			if (!(yield* pathExists(destination, baseRelative))) continue;
			if (previousBaseHashes.has(hash)) {
				const info = yield* fs.stat(destination).pipe(
					Effect.mapError(
						(cause) =>
							new ForgeError({
								path: baseRelative,
								message: "File Read Failed",
								cause,
							}),
					),
				);

				if (info.type === "File") continue;

				return yield* new ForgeError({
					path: baseRelative,
					message: "Managed Base Hash Mismatch",
				});
			}

			const existing = yield* readFile(destination, baseRelative);
			if ((yield* hashContent(existing)) !== hash)
				return yield* new ForgeError({
					path: baseRelative,
					message: "Managed Base Hash Mismatch",
				});
		}
	},
);
