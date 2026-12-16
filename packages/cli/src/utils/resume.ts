import { dirname } from "node:path";
import { log } from "@clack/prompts";
import { Apply, commandLabel, State } from "@ryuugg/core";
import { configuredPackageManager, reportApplied } from "../commands/lifecycle";
import { succeed } from "../outcome";
import { activeRun } from "../run";
import { runCliEffectValue } from "../runtime";
import { completionLine, completionNext } from "./completion";
import { tracksDependencies } from "./dependencies";
import { listAnd } from "./list";
import { reportRetainedFiles } from "./retained";

export async function finishInterrupted(
	projectRoot: string,
	command: ReadonlyArray<string>,
) {
	if (
		!(command[0] === "add" && command[1] === "--from") &&
		!command[1]?.startsWith("@")
	)
		await runCliEffectValue(State.clearStaging(projectRoot));

	const journal = await runCliEffectValue(State.readStateBundle(projectRoot));
	const resumed = await runCliEffectValue(Apply.resume(projectRoot, command));
	if (resumed === undefined) return false;
	if (resumed.addon) activeRun().report.addon = resumed.addon;

	reportApplied(resumed.result);
	reportRetainedFiles(resumed.result.retained);

	const removals = (journal?.publication?.removals ?? []).map(
		(removal) => removal.path,
	);

	const retainedRoots = resumed.result.retained
		.filter((path) => path.endsWith("/package.json"))
		.map((path) => dirname(path))
		.filter((root) => removals.some((path) => path.startsWith(`${root}/`)));

	if (retainedRoots.length > 0)
		log.info(
			`${listAnd.format(retainedRoots)} ${retainedRoots.length === 1 ? "is still a workspace package, so delete the folder" : "are still workspace packages, so delete those folders"} to finish the removal.`,
		);

	const manifest = await runCliEffectValue(State.readManifest(projectRoot));
	const applied = {
		dependenciesChanged: [
			...(journal?.publication?.writes ?? []),
			...(journal?.publication?.removals ?? []),
		].some((change) => tracksDependencies(change.path)),
	};

	const packageManager = configuredPackageManager(manifest.config);
	succeed(
		completionLine(
			`We finished ${commandLabel(command)}.`,
			applied,
			packageManager,
		),
		completionNext(applied, packageManager),
	);

	if (resumed.followUp !== undefined) log.warn(resumed.followUp);
	return true;
}
