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

	reportApplied(resumed);
	const manifest = await runCliEffectValue(State.readManifest(projectRoot));
	log.success(
		completionLine(
			`We finished ${commandLabel(command)}.`,
			{
				dependenciesChanged:
					journal?.publication?.writes.some((write) =>
						tracksDependencies(write.path),
					) ?? false,
			},
			configuredPackageManager(manifest.config),
		),
	);

	return true;
}
