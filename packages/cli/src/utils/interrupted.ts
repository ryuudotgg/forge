import { resolve } from "node:path";
import {
	type ResolutionPolicy,
	type StateBundle,
	StateError,
} from "@ryuugg/core";
import { Effect, FileSystem } from "effect";
import type { ManagedProject } from "../commands/lifecycle";
import { runCliEffectValue } from "../runtime";

export function interruptedMessage(projectRoot: string, journal: StateBundle) {
	return new StateError({
		filePath: resolve(projectRoot, ".forge/state.json"),
		reason: "command-interrupted",
		...(journal.command === undefined
			? {}
			: { interruptedCommand: journal.command }),
	}).message;
}

export function resumesCommand(
	project: Pick<ManagedProject, "journal">,
	command: ReadonlyArray<string>,
	options: { readonly resolutionPolicy?: ResolutionPolicy } = {},
) {
	const policy = options.resolutionPolicy;
	const identity =
		policy === "keep-user" || policy === "accept-forge"
			? [...command, `--${policy}`]
			: command;

	const recorded = project.journal?.command;
	return (
		recorded !== undefined &&
		recorded.length === identity.length &&
		recorded.every((token, index) => token === identity[index])
	);
}

export async function interruptedRunExplains(
	project: Pick<ManagedProject, "journal" | "projectRoot">,
	paths: ReadonlyArray<string>,
) {
	const publication = project.journal?.publication;
	const writes = new Set(publication?.writes.map((write) => write.path));
	const removals = new Set(
		publication?.removals.map((removal) => removal.path),
	);

	return await runCliEffectValue(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			for (const path of paths) {
				if (writes.has(path)) continue;

				const removed =
					removals.has(path) &&
					!(yield* fs.exists(resolve(project.projectRoot, path)));

				if (!removed) return false;
			}

			return true;
		}),
	);
}
