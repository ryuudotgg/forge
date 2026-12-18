import { dirname, join, posix, sep } from "node:path";
import { Effect, FileSystem, Option, Schema } from "effect";
import { checkedFile } from "./addon-files";
import { isUserOwned } from "./apply/attributes";
import { ConfigSchema, MODULE_CONFIG_FILE } from "./config";
import { ForgeError, Refusal } from "./errors";
import { formatJson } from "./format/json";
import { readInspectionState } from "./inspection-state";
import type { InstalledPlanningSeed, ProjectPlan } from "./planner";
import { projectPath, readText } from "./project-file";
import { lockfilePath, State, validBaseHash } from "./state";
import { encodeLockfile, type Lockfile, type Manifest } from "./state-format";

const needsUpdate = () =>
	new Refusal({
		message:
			"Forge couldn't verify this file's owner. Run forge update before detaching it.",
	});

const recordedModules = Effect.fn("Detach.recordedModules")(function* (
	root: string,
	manifest: Manifest,
) {
	const modules = [];
	for (const [id, record] of Object.entries(manifest.modules)) {
		const folder = record.root;
		if (!folder || !projectPath(folder)) return yield* needsUpdate();

		const raw = yield* readText(root, `${folder}/${MODULE_CONFIG_FILE}`);
		const config = Schema.decodeUnknownOption(
			Schema.fromJsonString(ConfigSchema),
		)(raw);

		if (Option.isNone(config) || config.value.id !== id)
			return yield* needsUpdate();

		modules.push({ ...config.value, root: folder });
	}

	return { modules, records: manifest.modules };
});

const replaceLock = Effect.fn("Detach.replaceLock")(
	function* (
		root: string,
		lockfile: Lockfile,
		verify: Effect.Success<ReturnType<typeof readInspectionState>>["verify"],
	) {
		const fs = yield* FileSystem.FileSystem;
		const destination = lockfilePath(root);
		const directory = yield* fs.makeTempDirectoryScoped({
			directory: dirname(destination),
			prefix: `.staging-${process.pid}-`,
		});

		const draft = join(directory, "lock.json");
		yield* fs.writeFileString(
			draft,
			formatJson(encodeLockfile(lockfile), { compact: false }),
		);

		yield* verify;
		yield* fs.rename(draft, destination);
	},
	Effect.scoped,
	(effect) =>
		effect.pipe(
			Effect.catchTag("PlatformError", (cause) =>
				Effect.fail(
					new ForgeError({
						message: "Forge couldn't save file ownership.",
						cause,
					}),
				),
			),
		),
);

export const detachFile = Effect.fn("Detach.file")(function* <E, R>(
	root: string,
	requested: string,
	preview: boolean,
	plan: (
		manifest: Manifest,
		seed: InstalledPlanningSeed,
	) => Effect.Effect<ProjectPlan, E, R>,
) {
	const input = requested.replaceAll(sep, "/");
	const path = posix.normalize(input);
	if (
		!projectPath(path) ||
		input.split("/").includes("..") ||
		/[*?]/.test(path) ||
		path
			.split("/")
			.some((part) =>
				[".forge", ".git", MODULE_CONFIG_FILE].includes(part.toLowerCase()),
			)
	)
		return yield* new Refusal({
			message: "Pass one generated file relative to the project root.",
		});

	const { manifest, lockfile, verify } = yield* readInspectionState(root).pipe(
		Effect.catchTag("ForgeError", () =>
			Effect.fail(
				new Refusal({
					message:
						"Check the Forge metadata in .forge before detaching a file.",
				}),
			),
		),
	);

	if (manifest.adoption)
		return yield* new Refusal({
			message: "Forge can't detach files in adopted workspaces.",
		});

	const current = yield* checkedFile(root, path, "state");
	const found = Object.entries(lockfile.artifacts).find(
		([, file]) => file.path === path,
	);

	if (!found)
		return yield* new Refusal({
			message: `Forge doesn't manage ${path} as a standalone file.`,
		});

	const [id, file] = found;
	if (file.detached) {
		if (!preview) yield* State.clearStaging(root);
		yield* verify;
		return { path, changed: false };
	}

	if (
		!current ||
		file.kind !== "file" ||
		file.definitionIds.length !== 1 ||
		!validBaseHash(file.hash) ||
		file.owner ||
		isUserOwned(undefined, path) ||
		file.base?.origin
	)
		return yield* new Refusal({
			message: "Choose an existing file managed by a single Forge definition.",
		});

	const seed = yield* recordedModules(root, manifest);
	yield* checkedFile(root, "package.json", "state");
	yield* checkedFile(root, ".nvmrc", "state");
	const { catalogPaths, writes } = yield* plan(manifest, seed);
	if (catalogPaths?.includes(path))
		return yield* new Refusal({
			message: `${path} is a shared dependency catalog. Forge needs it to manage workspace dependencies.`,
		});

	const write = writes.find((candidate) => candidate.artifactId === id);
	if (
		write?.kind !== "file" ||
		write.path !== path ||
		write.definitionIds.length !== 1 ||
		write.definitionIds[0] !== file.definitionIds[0]
	)
		return yield* needsUpdate();

	if (
		write.group ||
		writes.some((candidate) => candidate.group?.entry === path)
	)
		return yield* new Refusal({
			message: `${path} belongs to a starter group. Forge can't detach it on its own.`,
		});

	if (preview) yield* verify;
	else {
		yield* State.clearStaging(root);
		const { base: _base, ...record } = file;
		yield* replaceLock(
			root,
			{
				artifacts: {
					...lockfile.artifacts,
					[id]: { ...record, owner: "user", detached: true },
				},
			},
			verify,
		);
	}

	return { path, changed: true };
});
