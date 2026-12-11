import { log } from "@clack/prompts";
import { Apply, commandLabel, State } from "@ryuugg/core";
import { configuredPackageManager, reportApplied } from "../commands/lifecycle";
import { runCliEffectValue } from "../runtime";
import { completionLine } from "./completion";
import { tracksDependencies } from "./dependencies";

export async function finishInterrupted(
	projectRoot: string,
	command: ReadonlyArray<string>,
) {
	const journal = await runCliEffectValue(State.readStateBundle(projectRoot));
	const resumed = await runCliEffectValue(Apply.resume(projectRoot, command));
	if (resumed === undefined) return false;

	reportApplied(resumed.result);
	const manifest = await runCliEffectValue(State.readManifest(projectRoot));
	log.success(
		completionLine(
			`We finished ${commandLabel(command)}.`,
			{
				dependenciesChanged: [
					...(journal?.publication?.writes ?? []),
					...(journal?.publication?.removals ?? []),
				].some((change) => tracksDependencies(change.path)),
			},
			configuredPackageManager(manifest.config),
		),
	);

	if (resumed.followUp !== undefined) log.warn(resumed.followUp);
	return true;
}
