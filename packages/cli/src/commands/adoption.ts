import {
	type AdoptionChanges,
	type ApplyPlan,
	adoptedProject,
	isAdoptedAddon,
	planAdoption,
	readAdoption,
} from "@ryuugg/core";
import { adoptedCiFiles, vscodeFiles } from "@ryuugg/generators";
import { Exit } from "effect";
import { fail, recordChanges, remark, succeed } from "../outcome";
import { runMode } from "../run";
import { failureFromCause, runCliEffect, runCliEffectValue } from "../runtime";
import { interruptedMessage } from "../utils/interrupted";
import { listOr } from "../utils/list";
import { holdProjectLock } from "../utils/project-lock";
import {
	applyLifecyclePlan,
	endWithPreview,
	previewLifecyclePlan,
	reportLifecycleFailure,
} from "./lifecycle";
import type { ParsedValues } from "./registry";
import {
	commandWithResolution,
	resolutionArguments,
	updateSelection,
} from "./resolution";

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
		const preview = await previewLifecyclePlan(".", plan, options, mode);
		return endWithPreview(
			commandWithResolution(command, options.resolutionPolicy),
			init ? { ...preview, written: statePaths } : preview,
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

		const plan = await runCliEffectValue(planAdoption(".", project));
		await execute(plan, command, values);
	} finally {
		release?.();
	}
}

const tooling = {
	vscode: { name: "VS Code", render: () => vscodeFiles({}) },
	"github-ci": { name: "GitHub CI", render: adoptedCiFiles },
};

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

	const { only, args: selection } = updateSelection(values);
	const changes: AdoptionChanges = {};
	if (action === "update") {
		for (const id of only ?? project.installed) {
			if (!isAdoptedAddon(id) || !project.installed.has(id))
				fail(`${id} isn't installed in this workspace.`);

			changes[id] = tooling[id].render();
		}
	} else {
		const [addon] = args;
		if (
			args.length !== 1 ||
			!addon ||
			!isAdoptedAddon(addon) ||
			values.name !== undefined ||
			values.client === true
		) {
			const commands = Object.keys(tooling).map(
				(id) => `forge ${action} ${id}`,
			);

			const detail = addon
				? `Forge can't ${action} ${addon} with these arguments. `
				: "";

			fail(`${detail}At the workspace root, run ${listOr.format(commands)}.`);
		}

		const install = action === "add";
		const { name, render } = tooling[addon];
		if (!project.journal && install === project.installed.has(addon)) {
			remark(
				install ? `${name} is already installed.` : `${name} isn't installed.`,
			);

			return true;
		}

		changes[addon] = install ? render() : null;
	}

	const plan = await runCliEffectValue(planAdoption(".", project, changes));
	const command = [action, ...args, ...selection];
	await execute(only ? { ...plan, scoped: true } : plan, command, values);
	return true;
}
