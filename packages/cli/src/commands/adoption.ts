import {
	Apply,
	type ApplyPlan,
	adoptedProject,
	planAdoption,
	readAdoption,
} from "@ryuugg/core";
import { vscodeFiles } from "@ryuugg/generators";
import { Exit } from "effect";
import { fail, recordChanges, remark, succeed } from "../outcome";
import { runMode } from "../run";
import { failureFromCause, runCliEffect, runCliEffectValue } from "../runtime";
import { interruptedMessage } from "../utils/interrupted";
import { holdProjectLock } from "../utils/project-lock";
import {
	applyLifecyclePlan,
	endWithPreview,
	reportLifecycleFailure,
} from "./lifecycle";
import type { ParsedValues } from "./registry";
import { resolutionArguments } from "./resolution";

const statePaths = [".forge/lock.json", ".forge/manifest.json"];
async function execute(
	plan: ApplyPlan,
	command: ReadonlyArray<string>,
	values: ParsedValues,
) {
	const init = command[0] === "init";
	const mode = runMode();
	const options = { command, ...resolutionArguments(values)[0] };
	if (mode !== "apply") {
		const preview = await runCliEffect(Apply.previewPlan(".", plan, options));
		if (Exit.isFailure(preview))
			return reportLifecycleFailure(
				failureFromCause(preview.cause),
				"Forge would stop without changing anything.",
			);

		return endWithPreview(
			command,
			init ? { ...preview.value, written: statePaths } : preview.value,
			mode,
		);
	}

	const changes = await applyLifecyclePlan(".", plan, options);
	if (init) recordChanges({ written: statePaths, removed: [], moved: [] });
	succeed(
		init
			? "Forge recorded the mapped packages in .forge/."
			: changes.written.length || changes.removed.length
				? "Forge updated the workspace tooling."
				: "No workspace files needed updating.",
	);
}

export async function runInit(positionals: string[], values: ParsedValues) {
	if (positionals.length || typeof values.config !== "string" || !values.config)
		fail(
			"Run forge init --config mapping.json from the root of your pnpm workspace.",
		);

	const command = ["init", "--config", values.config];
	const mapping = await runCliEffectValue(readAdoption(".", values.config));
	const release =
		runMode() === "apply"
			? await holdProjectLock(".", command, { create: true })
			: undefined;

	try {
		const project = await runCliEffectValue(adoptedProject(".", mapping));
		if (!project) fail("Forge couldn't read the workspace mapping.");
		if (project.journal && project.journal.command?.[0] !== "init")
			fail(interruptedMessage(".", project.journal));

		if (project.initialized && !project.journal) {
			succeed("Forge already has this mapping.");
			return;
		}

		const plan = await runCliEffectValue(planAdoption(".", project, undefined));
		await execute(plan, command, values);
	} finally {
		release?.();
	}
}

export async function runAdopted(
	action: string,
	args: string[],
	values: ParsedValues,
) {
	const loaded = await runCliEffect(adoptedProject("."));
	if (Exit.isFailure(loaded))
		return reportLifecycleFailure(
			failureFromCause(loaded.cause),
			"We couldn't read this project's Forge metadata.",
		);

	const project = loaded.value;
	if (!project) return false;

	if (project.journal && project.journal.command?.[0] !== action)
		fail(interruptedMessage(".", project.journal));

	if (action === "update" && args.length)
		fail("Run forge update without an addon name.");

	const [addon] = args;
	if (
		action !== "update" &&
		(args.length !== 1 ||
			addon !== "vscode" ||
			values.name !== undefined ||
			values.client === true)
	)
		fail(
			`Adopted workspaces only support VS Code at the root.${addon ? ` Forge can't ${action} ${addon} with these arguments.` : ""} Run forge ${action} vscode.`,
		);

	const installed = project.ownedEditors.length > 0;
	const install = action === "update" ? installed : action === "add";
	if (!project.journal && action !== "update" && install === installed) {
		remark(
			install ? "VS Code is already installed." : "VS Code isn't installed.",
		);

		return true;
	}

	const plan = await runCliEffectValue(
		planAdoption(".", project, install ? vscodeFiles({}) : undefined),
	);

	const command = [action, ...args];
	await execute(plan, command, values);
	return true;
}
