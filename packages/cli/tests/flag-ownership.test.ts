import { describe, expect, it, vi } from "vitest";
import {
	type CommandName,
	flagApplies,
	type OptionKey,
	optionKeys,
	options,
} from "../src/cli";
import { type SubcommandDef, subcommands } from "../src/commands/registry";
import { runCli } from "../src/index";

const commandNames = Object.keys(subcommands).filter(
	(name): name is CommandName => Object.hasOwn(subcommands, name),
);

function flagArgs(key: OptionKey) {
	return options[key]?.type === "string" ? [`--${key}`, "x"] : [`--${key}`];
}

function stubCli() {
	const run = vi.fn(async (): Promise<void> => {});
	const stub: SubcommandDef = { description: "stub", run };
	const error = vi.fn();
	const setExitCode = vi.fn();
	const defaultCommand: readonly [string, SubcommandDef] = ["create", stub];
	return {
		run,
		error,
		setExitCode,
		cli: {
			checkRuntime: () => ({ ok: true, message: "" }),
			defaultCommand,
			error,
			exit: vi.fn(),
			getSubcommand: () => stub,
			log: vi.fn(),
			printHelp: vi.fn(),
			claimStdout: () => () => {},
			isTerminal: () => false,
			onExit: vi.fn(),
			writeResult: vi.fn(),
			setExitCode,
		},
	};
}

const cells = commandNames.flatMap((command) =>
	optionKeys.map((key) => ({
		command,
		key,
		applies: flagApplies(key, command),
	})),
);

describe("flag ownership", () => {
	it.each(cells.filter((cell) => !cell.applies))(
		"forge $command refuses --$key",
		async ({ command, key }) => {
			const test = stubCli();
			await runCli([command, ...flagArgs(key)], test.cli);

			expect(test.setExitCode).toHaveBeenCalledWith(1);
			expect(test.run).not.toHaveBeenCalled();
			expect(test.error).toHaveBeenCalledExactlyOnceWith(
				expect.stringMatching(
					new RegExp(`^forge ${command} doesn't take --${key}\\.`),
				),
			);
		},
	);

	it.each(
		cells.filter(
			(cell) => cell.applies && cell.key !== "help" && cell.key !== "version",
		),
	)("forge $command accepts --$key", async ({ command, key }) => {
		const test = stubCli();
		const source =
			key === "sha256" || key === "replace" ? ["--from", "addon.json"] : [];

		await runCli([command, ...source, ...flagArgs(key)], test.cli);

		expect(test.error).not.toHaveBeenCalled();
		expect(test.run).toHaveBeenCalledOnce();
	});
});
