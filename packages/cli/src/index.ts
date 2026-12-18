#!/bin/sh
import { realpathSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkRuntime, type EnvironmentCheck } from "@ryuugg/core";
import { version } from "../package.json" with { type: "json" };
import {
	findOptionMissingValue,
	flagIssue,
	isCommandName,
	isUnknownCommand,
	looseInvocation,
	parseCliArgs,
	runModeOf,
} from "./cli";
import { importArguments } from "./commands/import-addon";
import {
	defaultCommand,
	getSubcommand,
	type SubcommandDef,
} from "./commands/registry";
import {
	commandWithResolution,
	resolutionArguments,
	updateSelection,
} from "./commands/resolution";
import { type ResultCommand, resultEnvelope } from "./outcome";
import { InputMissing } from "./prompt";
import {
	type Ending,
	promptPolicyOf,
	type RunContext,
	runContext,
	terminalAttached,
} from "./run";
import { CommandEnd, withCliRuntime } from "./runtime";
import { printHelp } from "./utils/help";
import { holdProjectLock, refuseUnfinishedJournal } from "./utils/project-lock";

interface CliDependencies {
	readonly checkRuntime: () => EnvironmentCheck;
	readonly claimStdout: () => () => void;
	readonly defaultCommand: readonly [string, SubcommandDef];
	readonly error: (message: unknown) => void;
	readonly exit: (code?: number) => void;
	readonly getSubcommand: (name: string) => SubcommandDef | undefined;
	readonly isTerminal: () => boolean;
	readonly log: (message?: unknown) => void;
	readonly onExit: (listener: (code: number) => void) => void;
	readonly printHelp: () => void;
	readonly setExitCode: (code: number) => void;
	readonly writeResult: (text: string) => void;
}

function claimStdout() {
	const write = process.stdout.write;
	process.stdout.write = process.stderr.write.bind(process.stderr);
	return () => {
		process.stdout.write = write;
	};
}

const dependencies: CliDependencies = {
	checkRuntime,
	claimStdout,
	defaultCommand,
	error: console.error,
	exit: process.exit,
	getSubcommand,
	isTerminal: terminalAttached,
	log: console.log,
	onExit: (listener) => {
		process.once("exit", listener);
	},
	printHelp,
	setExitCode: (code) => {
		process.exitCode = code;
	},
	writeResult: (text) => {
		writeAll(1, text);
	},
};

function errorCode(error: unknown) {
	return error instanceof Error && "code" in error ? error.code : undefined;
}

function writeAll(fd: number, text: string) {
	const bytes = Buffer.from(text);
	const pause = new Int32Array(new SharedArrayBuffer(4));

	let offset = 0;
	while (offset < bytes.length)
		try {
			offset += writeSync(fd, bytes, offset);
		} catch (error) {
			const code = errorCode(error);
			if (code === "EPIPE") return;
			if (code !== "EAGAIN") throw error;

			Atomics.wait(pause, 0, 0, 10);
		}
}

const resultCommands: ReadonlyArray<ResultCommand> = [
	"init",
	"create",
	"add",
	"remove",
	"update",
	"detach",
];

function resultCommandOf(name: string | undefined) {
	return resultCommands.find((command) => command === name);
}

function errorEnding(error: unknown): Ending {
	if (error instanceof InputMissing)
		return {
			status: "error",
			message: `There's no terminal to answer "${error.question}".`,
		};

	return {
		status: "error",
		message: error instanceof Error ? error.message : String(error),
	};
}

function reportResults(
	cli: CliDependencies,
	command: ResultCommand,
	context: RunContext,
) {
	const release = cli.claimStdout();
	cli.onExit((code) => {
		release();

		if (context.mode === "diff" && !context.json) {
			const { ending } = context.report;
			const patch = ending?.status === "preview" && ending.changes.diff?.patch;
			if (patch) cli.writeResult(patch);
			return;
		}

		cli.writeResult(
			`${JSON.stringify(resultEnvelope(command, context, code))}\n`,
		);
	});
}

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
		const loose = looseInvocation(args);
		const missingValue = findOptionMissingValue(args);
		const message = loose.preset
			? "forge create no longer takes --preset. Pass --yes to take Forge's defaults, or --config with a JSON file."
			: missingValue === undefined
				? "We don't recognize that option. Run forge --help to see the available flags."
				: `${missingValue} needs a value. Run forge --help to see the available flags.`;

		const resultCommand = loose.json
			? resultCommandOf(loose.command ?? cli.defaultCommand[0])
			: undefined;

		if (resultCommand !== undefined) {
			const context = runContext();
			context.report.ending = { status: "error", message };
			reportResults(cli, resultCommand, context);
		}

		cli.error(message);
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

	let context = runContext();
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
		const command = cmd ?? cli.defaultCommand[1];
		const mode = runModeOf(values);
		context = runContext(
			mode,
			promptPolicyOf(name ?? "", values, cli.isTerminal()),
			values.json === true,
		);

		const resultCommand =
			command.result === true && (values.json === true || mode === "diff")
				? resultCommandOf(name)
				: undefined;

		if (resultCommand !== undefined) reportResults(cli, resultCommand, context);

		const issue =
			name !== undefined && isCommandName(name)
				? flagIssue(name, values)
				: undefined;

		if (issue !== undefined) {
			context.report.ending = { status: "error", message: issue };
			cli.error(issue);
			cli.setExitCode(1);
			return;
		}

		const commandArgs = cmd ? positionals.slice(1) : positionals;
		const machineOutput =
			resultCommand !== undefined ||
			command.machineOutput === "always" ||
			(command.machineOutput === true && values.json === true);

		if (!machineOutput) cli.log();

		if (values.only !== undefined && commandArgs.length)
			throw new Error("Pass each addon ID with --only.");

		if (mode === "diff" && commandArgs.length)
			throw new Error("Run forge update --diff without positional arguments.");

		if (command.arg && command.argRequired && commandArgs.length === 0) {
			const usage = `Usage: forge ${subcommand} ${command.arg}`;
			context.report.ending = { status: "error", message: usage };
			cli.error(usage);
			cli.exit(1);
			return;
		}

		if (values.from !== undefined && commandArgs.length)
			throw new Error("Use --from without an addon name.");

		const locksProject = command.locksProject === true && mode === "apply";
		await withCliRuntime(
			async () => {
				const identity = commandWithResolution(
					[
						subcommand ?? "",
						...commandArgs,
						...importArguments(values),
						...updateSelection(values).args,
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
						command.locksProject &&
						subcommand &&
						(await (
							await import("./commands/adoption")
						).runAdopted(subcommand, commandArgs, values))
					)
						return;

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
			context,
		);

		if (context.report.softFailure !== undefined) cli.setExitCode(1);
		if (!machineOutput) cli.log();
	} catch (error) {
		if (error instanceof CommandEnd) {
			cli.setExitCode(error.status);
			return;
		}

		const ending = errorEnding(error);
		context.report.ending ??= ending;
		cli.error(ending.message);
		cli.setExitCode(1);
	}
}

if (isEntryPoint(import.meta.url, process.argv[1]))
	await runCli(process.argv.slice(2));
