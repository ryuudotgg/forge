import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { log } from "@clack/prompts";
import {
	commandLabel,
	PROJECT_LOCK_PATH,
	ProjectLock,
	State,
} from "@ryuugg/core";
import { Exit } from "effect";
import { failureFromCause, runCliEffect, runCliEffectValue } from "../runtime";
import { interruptedMessage } from "./interrupted";

export async function holdProjectLock(
	projectRoot: string,
	command: ReadonlyArray<string>,
): Promise<() => void> {
	const exit = await runCliEffect(ProjectLock.acquire(projectRoot, command));
	if (Exit.isFailure(exit)) {
		log.error(failureFromCause(exit.cause).message);
		process.exit(1);
	}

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
		if (heldBy(path) === process.pid) rmSync(path, { force: true });
	};

	process.on("exit", release);
	await runCliEffectValue(State.clearStaging(projectRoot));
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

	log.error(interruptedMessage(projectRoot, journal));
	process.exit(1);
}
