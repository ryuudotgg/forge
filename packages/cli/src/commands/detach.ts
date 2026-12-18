import {
	detachFile,
	type InstalledPlanningSeed,
	type Manifest,
	Planner,
	packageManagerCommand,
	readPersistedCommandVersions,
	runtimeCommand,
} from "@ryuugg/core";
import { type ForgeConfig, loadDefinitionRegistry } from "@ryuugg/generators";
import { Effect } from "effect";
import { normalizedSettings } from "../config/settings";
import { recordChanges, succeed } from "../outcome";
import { activeRun, runMode } from "../run";
import { runCliEffectValue } from "../runtime";
import { holdProjectLock } from "../utils/project-lock";

const installedPlan = Effect.fn("Detach.installedPlan")(function* (
	manifest: Manifest,
	seed: InstalledPlanningSeed,
) {
	const config: ForgeConfig = normalizedSettings(manifest.config);
	const versions = yield* readPersistedCommandVersions(
		".",
		runtimeCommand(config.runtime ?? "Node.js"),
		packageManagerCommand(config.packageManager ?? "pnpm"),
	);

	const planner = yield* Planner;
	return yield* planner.planInstalled(
		".",
		config,
		manifest.installs,
		loadDefinitionRegistry().registry,
		versions,
		seed,
	);
});

export async function runDetach(args: string[]) {
	const [requested] = args;
	if (!requested || args.length !== 1)
		throw new Error("Pass one generated file to forge detach.");

	const preview = runMode() === "preview";
	const release = preview
		? undefined
		: await holdProjectLock(".", ["detach", requested]);

	try {
		const { path, changed } = await runCliEffectValue(
			detachFile(".", requested, preview, installedPlan),
		);

		activeRun().report.detached = changed ? [path] : [];

		if (!changed) {
			succeed(`Forge has already detached ${path}.`);
			return;
		}

		recordChanges({ written: [".forge/lock.json"], removed: [], moved: [] });
		succeed(
			preview
				? `Forge would permanently stop managing ${path}. Nothing was written.`
				: `Forge no longer manages ${path}. Your file is unchanged.`,
		);
	} finally {
		release?.();
	}
}
