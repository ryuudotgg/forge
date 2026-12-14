import { readFileSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { log } from "@clack/prompts";
import {
	commandLabel,
	PROJECT_LOCK_PATH,
	ProjectLock,
	State,
} from "@ryuugg/core";
import { Exit } from "effect";
import { fail } from "../outcome";
import { failureFromCause, runCliEffect, runCliEffectValue } from "../runtime";
import { interruptedMessage } from "./interrupted";

export async function holdProjectLock(
	projectRoot: string,
	command: ReadonlyArray<string>,
	options?: { readonly create: boolean },
): Promise<() => void> {
	const exit = await runCliEffect(
		ProjectLock.acquire(projectRoot, command, options),
	);

	if (Exit.isFailure(exit)) fail(failureFromCause(exit.cause).message);

	const acquisition = exit.value;
	if (acquisition._tag === "Unmanaged") return () => {};

	if (acquisition._tag === "TookOver")
		log.warn(
			`${commandLabel(acquisition.previous.command)} (process ${acquisition.previous.pid}) is no longer running, so we're taking over this project.`,
		);

	// Exit handlers run synchronously, and process.exit ends most failed commands.
	const release = () => {
		process.off("exit", release);
		const path = join(projectRoot, PROJECT_LOCK_PATH);
		if (heldBy(path) !== process.pid) return;

		rmSync(path, { force: true });

		if (acquisition._tag === "Acquired" && acquisition.createdDirectory) {
			try {
				rmdirSync(join(projectRoot, ".forge"));
			} catch {
				return;
			}
		}
	};

	process.on("exit", release);
	return release;
}

function heldBy(path: string) {
	try {
		const holder: unknown = JSON.parse(readFileSync(path, "utf8"));
		return typeof holder === "object" && holder !== null && "pid" in holder
			? holder.pid
			: undefined;
	} catch {
		return undefined;
	}
}

export async function refuseUnfinishedJournal(projectRoot: string) {
	const journal = await runCliEffectValue(State.readStateBundle(projectRoot));
	if (journal === undefined) return;
	fail(interruptedMessage(projectRoot, journal));
}
