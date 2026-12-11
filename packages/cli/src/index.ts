#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
	checkRuntime,
	commandWithResolution,
	type EnvironmentCheck,
} from "@ryuugg/core";
import { version } from "../package.json" with { type: "json" };
import {
	findOptionMissingValue,
	flagIssue,
	isCommandName,
	isUnknownCommand,
	parseCliArgs,
	runModeOf,
} from "./cli";
import {
	defaultCommand,
	getSubcommand,
	type SubcommandDef,
} from "./commands/registry";
import { resolutionArguments } from "./commands/resolution";
import { CommandEnd, withCliRuntime } from "./runtime";
import { printHelp } from "./utils/help";
import { holdProjectLock, refuseUnfinishedJournal } from "./utils/project-lock";

interface CliDependencies {
	readonly checkRuntime: () => EnvironmentCheck;
	readonly defaultCommand: readonly [string, SubcommandDef];
	readonly error: (message: unknown) => void;
	readonly exit: (code?: number) => void;
	readonly getSubcommand: (name: string) => SubcommandDef | undefined;
	readonly log: (message?: unknown) => void;
	readonly printHelp: () => void;
	readonly setExitCode: (code: number) => void;
}

const dependencies: CliDependencies = {
	checkRuntime,
	defaultCommand,
	error: console.error,
	exit: process.exit,
	getSubcommand,
	log: console.log,
	printHelp,
	setExitCode: (code) => {
		process.exitCode = code;
	},
};

export function isEntryPoint(
	entrypoint: string,
	invokedPath: string | undefined,
): boolean {
	if (!invokedPath) return false;

	try {
		return realpathSync(invokedPath) === fileURLToPath(entrypoint);
	} catch {
		return false;
	}
}

export async function runCli(
	args: readonly string[],
	cli: CliDependencies = dependencies,
): Promise<void> {
	const runtimeCheck = cli.checkRuntime();
	if (!runtimeCheck.ok) {
		cli.error(runtimeCheck.message);
		cli.exit(1);
		return;
	}

	let parsed: ReturnType<typeof parseCliArgs>;
	try {
		parsed = parseCliArgs(args);
	} catch {
		const missingValue = findOptionMissingValue(args);

		cli.error(
			missingValue === undefined
				? "We don't recognize that option. Run forge --help to see the available flags."
				: `${missingValue} needs a value. Run forge --help to see the available flags.`,
		);

		cli.setExitCode(1);

		return;
	}

	const { values, positionals } = parsed;
	if (values.help) {
		cli.printHelp();
		cli.exit(0);
		return;
	}

	if (values.version) {
		cli.log(`We're on Forge v${version}`);
		cli.exit(0);
		return;
	}

	const subcommand = positionals[0];
	const cmd = subcommand ? cli.getSubcommand(subcommand) : undefined;
	try {
		if (isUnknownCommand(subcommand, cmd)) {
			cli.error(
				"We don't recognize that command. Run forge --help to see what forge can do.",
			);

			cli.setExitCode(1);
			return;
		}

		const name = cmd === undefined ? cli.defaultCommand[0] : subcommand;
		const issue =
			name !== undefined && isCommandName(name)
				? flagIssue(name, values)
				: undefined;

		if (issue !== undefined) {
			cli.error(issue);
			cli.setExitCode(1);
			return;
		}

		const command = cmd ?? cli.defaultCommand[1];
		const commandArgs = cmd ? positionals.slice(1) : positionals;

		const machineOutput = command.machineOutput && values.json === true;
		if (!machineOutput) cli.log();

		if (command.arg && command.argRequired && commandArgs.length === 0) {
			cli.error(`Usage: forge ${subcommand} ${command.arg}`);
			cli.exit(1);
			return;
		}

		const mode = runModeOf(values);
		const locksProject = command.locksProject === true && mode === "apply";
		await withCliRuntime(
			async () => {
				const identity = commandWithResolution(
					[
						subcommand ?? "",
						...commandArgs,
						...(typeof values.name === "string" ? ["--name", values.name] : []),
						...(values.client === true ? ["--client"] : []),
					],
					resolutionArguments(values)[0]?.resolutionPolicy,
				);

				const release = locksProject
					? await holdProjectLock(".", identity)
					: undefined;

				try {
					if (
						locksProject &&
						(await (
							await import("./utils/resume")
						).finishInterrupted(".", identity))
					)
						return;

					await command.run(commandArgs, values);
					if (locksProject) await refuseUnfinishedJournal(".");
				} finally {
					release?.();
				}
			},
			undefined,
			mode,
		);

		if (!machineOutput) cli.log();
	} catch (error) {
		if (error instanceof CommandEnd) {
			cli.setExitCode(error.status);
			return;
		}

		cli.error(error instanceof Error ? error.message : error);
		cli.setExitCode(1);
	}
}

if (isEntryPoint(import.meta.url, process.argv[1]))
	await runCli(process.argv.slice(2));
