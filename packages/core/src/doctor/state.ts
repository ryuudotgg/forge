import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { posix } from "node:path";
import { Effect, Option, Result, Schema } from "effect";
import {
	addonBytes,
	addonFile,
	installedAddons,
	snapshotPath,
} from "../addon-files";
import { artifactModuleId } from "../artifact-id";
import { ConfigSchema, MODULE_CONFIG_FILE } from "../config";
import { ForgeError } from "../errors";
import { readInspectionState } from "../inspection-state";
import { projectPath, readText } from "../project-file";
import {
	decodeHolder,
	PROJECT_LOCK_PATH,
	processRunning,
} from "../project-lock";
import {
	basePath,
	lockfilePath,
	manifestPath,
	State,
	stateBundlePath,
	validBaseHash,
} from "../state";
import {
	decodeStateBundle,
	recordedCliVersion,
	StateBundleCliVersionSchema,
} from "../state-format";
import { type Finding, finding } from "./finding";

const manifestFile = manifestPath(".");
const lockFile = lockfilePath(".");
const journal = stateBundlePath(".");

function invalidLock() {
	return finding(
		"invalid-lock",
		lockFile,
		"Forge can't verify the project lock.",
		"Restore the Forge lock and manifest from the same revision.",
	);
}

function invalidManifest() {
	return finding(
		"invalid-config",
		manifestFile,
		"Forge can't read the project configuration.",
		"Check the manifest or restore it from version control.",
	);
}

const activeCommand = Effect.fn("Doctor.activeCommand")(function* (
	root: string,
) {
	const lock = yield* readText(root, PROJECT_LOCK_PATH).pipe(
		Effect.catch(() => Effect.undefined),
	);

	const holder = Option.getOrUndefined(decodeHolder(lock));
	if (
		holder &&
		holder.host === hostname() &&
		holder.pid > 0 &&
		processRunning(holder.pid)
	)
		return finding(
			"unverified",
			PROJECT_LOCK_PATH,
			"A Forge command is still running.",
			"Wait for it to finish, then run forge doctor again.",
		);
});

function changed(path: string) {
	return finding(
		"unverified",
		path,
		"Forge metadata changed during the check.",
		"Wait for other Forge commands to finish, then run forge doctor again.",
	);
}

const interrupted = Effect.fn("Doctor.interrupted")(function* (root: string) {
	const raw = yield* readText(root, journal).pipe(Effect.result);
	const active = yield* activeCommand(root);
	if (active) return active;

	const current = yield* readText(root, journal).pipe(Effect.result);
	if (Result.isFailure(raw) && Result.isFailure(current))
		return finding(
			"invalid-lock",
			journal,
			"Forge can't read the command journal.",
			"Check that the journal is a readable UTF-8 file and try again.",
		);

	if (
		Result.isFailure(raw) ||
		raw.success === undefined ||
		Result.isFailure(current) ||
		current.success !== raw.success
	)
		return changed(journal);

	const cliVersion = recordedCliVersion(
		raw.success,
		StateBundleCliVersionSchema,
	);

	const decoded = yield* State.refuseOlderCli(
		root,
		cliVersion === undefined ? {} : { cliVersion },
	).pipe(
		Effect.andThen(decodeStateBundle(raw.success, journal)),
		Effect.result,
	);

	if (
		Result.isFailure(decoded) &&
		(decoded.failure._tag === "UnknownStateVersion" ||
			decoded.failure._tag === "OlderCli")
	)
		return finding(
			"interrupted-run",
			journal,
			"Forge can't read this command journal version.",
			"Use the Forge version that wrote the journal or a newer release before attempting recovery.",
		);

	const bundle = Result.isSuccess(decoded) ? decoded.success : undefined;
	const name = bundle?.command?.[0];
	const action =
		name === "create"
			? "Save any edits and run forge create again in a fresh directory."
			: bundle?.publication &&
					name &&
					["init", "add", "remove", "update"].includes(name)
				? `Rerun forge ${name} with the same options to finish the interrupted command.`
				: "Check that no command is running, restore the project from version control, then remove .forge/state.json.";

	return finding(
		"interrupted-run",
		journal,
		"A Forge command hasn't finished.",
		action,
	);
});

export const doctorState = Effect.fn("Doctor.state")(function* (root: string) {
	const active = yield* activeCommand(root);
	if (active) return { findings: [active] };

	const pair = yield* readInspectionState(root).pipe(Effect.result);
	if (Result.isFailure(pair)) {
		const error = pair.failure;
		if (error._tag === "Refusal")
			return { findings: [yield* interrupted(root)] };

		if (
			error._tag === "ManifestMissing" &&
			!(yield* addonFile(root, lockFile, "state").pipe(
				Effect.orElseSucceed(() => true),
			))
		)
			return yield* new ForgeError({
				message: "Run forge doctor at the root of a Forge project.",
			});

		const source = error._tag === "ForgeError" ? error.path : error.filePath;
		const path =
			source === lockfilePath(root)
				? lockFile
				: source === manifestPath(root)
					? manifestFile
					: source;

		if (path === journal)
			return {
				findings: [
					finding(
						"invalid-lock",
						journal,
						"Forge can't safely read the command journal.",
						"Check the .forge directory and restore the journal from a trusted copy.",
					),
				],
			};

		if (error._tag === "OlderCli" || error._tag === "UnknownStateVersion")
			return {
				findings: [
					finding(
						path === lockFile ? "invalid-lock" : "invalid-config",
						path ?? manifestFile,
						"This version of Forge can't read the project state.",
						"Use the Forge version that wrote this project or a newer release.",
					),
				],
			};

		return {
			findings: [path === lockFile ? invalidLock() : invalidManifest()],
		};
	}

	const report = yield* checkState(root, pair.success);
	const verified = yield* pair.success.verify.pipe(Effect.result);
	if (Result.isFailure(verified)) return { findings: [changed(manifestFile)] };

	return report;
});

const checkState = Effect.fn("Doctor.checkState")(function* (
	root: string,
	{
		manifest,
		lockfile,
		paths,
	}: Effect.Success<ReturnType<typeof readInspectionState>>,
) {
	if (!manifest.adoption && paths.size === 0)
		return { findings: [invalidLock()] };

	const bases = new Set<string>();
	const findings: Finding[] = [];
	const roots = new Map<string, string>();
	for (const [artifact, { path, hash, base }] of Object.entries(
		lockfile.artifacts,
	)) {
		const id = artifactModuleId(artifact);
		if (id && posix.basename(path) === MODULE_CONFIG_FILE) {
			if (roots.has(id)) return { findings: [...findings, invalidLock()] };
			roots.set(id, posix.dirname(path));
		}

		if (!validBaseHash(hash) || (base && !validBaseHash(base.hash)))
			return { findings: [...findings, invalidLock()] };

		if (
			manifest.adoption &&
			!(yield* addonFile(root, path, "state").pipe(
				Effect.catch(() => Effect.undefined),
			))
		)
			findings.push(
				finding(
					"invalid-config",
					path,
					"The recorded workspace tool file is missing or unsafe.",
					"Restore the file from version control.",
				),
			);

		if (!base || bases.has(base.hash)) continue;

		bases.add(base.hash);
		const file = basePath(".", base.hash);
		const bytes = yield* addonBytes(root, file, "state").pipe(
			Effect.catch(() => Effect.undefined),
		);

		if (
			!bytes ||
			createHash("sha256").update(bytes).digest("hex") !== base.hash
		)
			findings.push(
				finding(
					"missing-base",
					file,
					"The saved comparison file is missing or damaged.",
					"Restore this file from the same revision as .forge/lock.json.",
				),
			);
	}

	if (manifest.adoption) return { findings };

	for (const record of manifest.imports ?? []) {
		const installed = yield* installedAddons(root, [record]).pipe(
			Effect.result,
		);

		if (Result.isFailure(installed))
			findings.push(
				finding(
					"invalid-lock",
					snapshotPath(record),
					"Forge can't verify the saved addon descriptor.",
					"Restore the addon descriptor from the same revision as the manifest.",
				),
			);
	}

	const modules = [];
	for (const [id, module] of Object.entries(manifest.modules)) {
		const folder = module.root ?? roots.get(id);
		if (!folder || !projectPath(folder))
			return { findings: [...findings, invalidManifest()] };

		modules.push({ root: folder, definitionIds: module.definitionIds });
		const path = `${folder}/${MODULE_CONFIG_FILE}`;
		const raw = yield* readText(root, path).pipe(
			Effect.catch(() => Effect.undefined),
		);

		const config = Schema.decodeResult(Schema.fromJsonString(ConfigSchema))(
			raw ?? "",
		);

		if (Result.isFailure(config) || config.success.id !== id)
			findings.push(
				finding(
					"invalid-config",
					path,
					"The module configuration is missing, invalid or has the wrong ID.",
					"Restore the module's forge.json with its original ID.",
				),
			);
	}

	return { config: manifest.config, modules, paths, findings };
});
