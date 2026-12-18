import { Effect } from "effect";
import { addonFile } from "./addon-files";
import { ownerConflict } from "./addon-import";
import { checkAdoption } from "./adoption";
import {
	ForgeError,
	LockfileMissing,
	ManifestMissing,
	Refusal,
} from "./errors";
import { projectPath, readText } from "./project-file";
import { lockfilePath, manifestPath, State, stateBundlePath } from "./state";

function invalidLock() {
	return new ForgeError({
		path: lockfilePath("."),
		message: "The recorded artifacts are invalid.",
	});
}

export const readInspectionState = Effect.fn("Inspect.readState")(function* (
	root: string,
) {
	const readPair = Effect.gen(function* () {
		if (yield* addonFile(root, stateBundlePath("."), "state"))
			return yield* new Refusal({
				message:
					"A Forge command is unfinished. Rerun it with the same options before inspecting this project.",
			});

		const manifest = yield* readText(root, manifestPath("."), "state");
		if (manifest === undefined)
			return yield* new ManifestMissing({ filePath: manifestPath(root) });

		const lockfile = yield* readText(root, lockfilePath("."), "state");
		if (lockfile === undefined)
			return yield* new LockfileMissing({ filePath: lockfilePath(root) });

		return { manifest, lockfile };
	});

	const raw = yield* readPair;
	const { manifest, lockfile: lock } = yield* State.decodeInspectionState(
		root,
		raw,
	);

	const changed = new Refusal({
		message:
			"Forge metadata changed during inspection. Run forge inspect again.",
	});

	const verify = Effect.gen(function* () {
		const current = yield* readPair.pipe(Effect.mapError(() => changed));
		if (raw.manifest !== current.manifest || raw.lockfile !== current.lockfile)
			return yield* changed;
	});

	if (manifest.adoption)
		yield* checkAdoption(manifest.adoption, manifest, lock);
	else if (lock.adoptionHash !== undefined) return yield* invalidLock();

	const paths = new Set<string>();
	for (const { path, definitionIds } of Object.values(lock.artifacts)) {
		if (
			!projectPath(path) ||
			paths.has(path) ||
			definitionIds.some((name) => !name || /\p{Cc}/u.test(name))
		)
			return yield* invalidLock();

		paths.add(path);
	}

	if (ownerConflict(manifest.imports ?? [], paths)) return yield* invalidLock();

	return { manifest, lockfile: lock, paths, verify };
});
