import { log } from "@clack/prompts";
import {
	type AddonDefinition,
	type InstallRecord,
	LONG_RUNNING_TIMEOUT_MS,
	packageManagerExecCommand,
	packageManagerInstallCommand,
	Subprocess,
	trackedFiles,
	workingTreeStatus,
} from "@ryuugg/core";
import { configWithSwitch, type ResolvedForgeConfig } from "@ryuugg/generators";
import { Exit } from "effect";
import { exitWithError, fail, remark, succeed } from "../outcome";
import { runMode } from "../run";
import { failureFromCause, runCliEffect } from "../runtime";
import { interruptedRunExplains, resumesCommand } from "../utils/interrupted";
import { progress } from "../utils/progress";
import {
	applyInstalledPlan,
	configuredPackageManager,
	type ManagedProject,
} from "./lifecycle";
import type { ResolutionArguments } from "./resolution";

interface SwitchRequest {
	readonly addon: AddonDefinition<ResolvedForgeConfig>;
	readonly holder: AddonDefinition<ResolvedForgeConfig>;
	readonly installs: ReadonlyArray<InstallRecord>;
	readonly command: ReadonlyArray<string>;
	readonly noInstall: boolean;
	readonly resolution: ResolutionArguments;
}

function shellCommand(operation: {
	readonly command: string;
	readonly args: ReadonlyArray<string>;
}) {
	return [operation.command, ...operation.args].join(" ");
}

async function operationFailure(
	projectRoot: string,
	operation: { readonly command: string; readonly args: ReadonlyArray<string> },
) {
	const exit = await runCliEffect(
		Subprocess.run({
			command: operation.command,
			args: operation.args,
			cwd: projectRoot,
			timeoutMs: LONG_RUNNING_TIMEOUT_MS,
			outputMode: "pipe",
		}),
	);

	return Exit.isSuccess(exit)
		? undefined
		: failureFromCause(exit.cause).message;
}

function pathChunks(paths: ReadonlyArray<string>) {
	const chunks: string[][] = [];

	let chunk: string[] = [];
	let bytes = 0;
	for (const path of paths) {
		const argument = `./${path}`;
		const size = Buffer.byteLength(argument) + 1;
		if (bytes + size > 96 * 1024 && chunk.length > 0) {
			chunks.push(chunk);
			chunk = [];
			bytes = 0;
		}

		chunk.push(argument);
		bytes += size;
	}

	if (chunk.length > 0) chunks.push(chunk);

	return chunks;
}

export async function runSwitch(
	project: ManagedProject,
	request: SwitchRequest,
) {
	const { addon, holder, installs } = request;
	if (runMode() !== "apply")
		fail(
			`Switching from ${holder.name} to ${addon.name} also installs dependencies and reformats your files, so Forge can't preview it. Nothing was written.`,
		);

	const switching = addon.switching;
	if (switching === undefined)
		throw new Error(`Addon Switching Missing: ${addon.id}`);

	const resuming = resumesCommand(
		project,
		request.command,
		request.resolution[0],
	);

	const status = await runCliEffect(
		resuming
			? workingTreeStatus(project.projectRoot, [".forge"])
			: workingTreeStatus(project.projectRoot),
	);

	if (Exit.isFailure(status))
		fail("We couldn't check this project's Git status. Nothing was changed.");

	if (
		status.value._tag !== "Clean" &&
		!(
			status.value._tag === "Dirty" &&
			resuming &&
			(await interruptedRunExplains(project, status.value.paths ?? []))
		)
	)
		fail(
			status.value._tag === "Dirty"
				? `We can't switch from ${holder.name} to ${addon.name} while you have uncommitted changes. Commit or stash them first.`
				: `We can't switch from ${holder.name} to ${addon.name} until Git tracks this project. Commit your project first.`,
		);

	const committed = await runCliEffect(trackedFiles(project.projectRoot));
	if (Exit.isFailure(committed))
		fail(
			"We couldn't read the files Git tracks in this project. Nothing was changed.",
		);

	const departing = {
		definitionIds: [holder.id],
		committedPaths: committed.value,
	};

	log.info(
		`This project uses ${holder.name}, so we're switching it to ${addon.name}.`,
	);

	const config = configWithSwitch(project.config, holder.id, addon.id);
	const packageManager = configuredPackageManager(config);
	const install = packageManagerInstallCommand(packageManager);
	const reformat = (paths: ReadonlyArray<string>) =>
		packageManagerExecCommand(packageManager, switching.reformat.bin, [
			...switching.reformat.args,
			...paths,
		]);

	const formatStep = project.detachedPaths?.size
		? `reformat the tracked files with ${addon.name} except those marked detached by "forge inspect --json"`
		: `"${shellCommand(reformat(["."]))}"`;

	const remaining = `Run "${shellCommand(install)}", then ${formatStep}, then "forge update --keep-user" inside the project to finish the switch.`;

	const applied = await applyInstalledPlan(
		project.projectRoot,
		config,
		installs,
		undefined,
		{
			...request.resolution[0],
			command: request.command,
			departing,
			followUp: remaining,
		},
	);

	for (const { path, lines } of applied.dropped) {
		const removed = `${holder.name} is gone, so we removed ${path} and the changes you made to it.`;
		const kept = lines.trim();
		log.warn(
			kept === ""
				? `${removed} They're still in your last commit.`
				: `${removed} They're still in your last commit:\n${kept}`,
		);
	}

	if (request.noInstall) {
		remark(
			`We switched the addon configuration from ${holder.name} to ${addon.name}, but haven't installed its dependencies or reformatted your files yet. ${remaining}`,
			"warn",
		);

		return;
	}

	const steps = progress();
	steps.start("We're installing your dependencies...");
	const installFailure = await operationFailure(project.projectRoot, install);
	if (installFailure !== undefined) {
		steps.stop("We couldn't install your dependencies.");
		const sentence = `The configuration was switched, but the install failed. ${remaining}`;
		log.error(sentence);
		log.message(installFailure);
		exitWithError(sentence);
	}

	steps.stop("We've installed your dependencies!");

	steps.start(`Reformatting this project's tracked files with ${addon.name}.`);

	const files = await runCliEffect(trackedFiles(project.projectRoot));
	if (Exit.isFailure(files)) {
		steps.stop("We couldn't read this project's tracked files.");
		fail(
			`The configuration was switched and dependencies installed, but reformatting couldn't start. ${remaining}`,
		);
	}

	const formatPaths = files.value.filter(
		(path) => !project.detachedPaths?.has(path.toLowerCase()),
	);

	for (const chunk of pathChunks(formatPaths)) {
		const reformatFailure = await operationFailure(
			project.projectRoot,
			reformat(chunk),
		);

		if (reformatFailure !== undefined) {
			steps.stop("Reformatting didn't finish.");
			const sentence = `The configuration was switched and dependencies installed, but reformatting failed. ${remaining}`;
			log.error(sentence);
			log.message(reformatFailure);
			exitWithError(sentence);
		}
	}

	steps.stop("Reformatted this project's tracked files.");

	await applyInstalledPlan(project.projectRoot, config, installs, undefined, {
		command: ["update"],
		resolutionPolicy: "user",
		departing,
	});

	succeed(
		`We switched this project from ${holder.name} to ${addon.name}. Review the changes and commit them.`,
	);
}
