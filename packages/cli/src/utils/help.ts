import { log } from "@clack/prompts";
import { platforms } from "@ryuugg/generators";
import color from "picocolors";
import {
	type CLIOption,
	type CommandName,
	flagApplies,
	flagMeaning,
	type OptionKey,
	optionKeys,
	options,
} from "../cli";
import { type SubcommandDef, subcommands } from "../commands/registry";
import type { Choices } from "./choices";

interface HelpSection {
	readonly title: string;
	readonly command: CommandName;
	readonly keys: ReadonlyArray<OptionKey>;
}

const helpOrder: ReadonlyArray<readonly [CommandName, string]> = [
	["create", "forge [create] options"],
	["init", "forge init options"],
	["list", "forge list options"],
	["info", "forge info options"],
	["inspect", "forge inspect options"],
	["detach", "forge detach options"],
	["doctor", "forge doctor options"],
	["add", "forge add options"],
	["remove", "forge remove options"],
	["update", "forge update options"],
];

function isGlobal(key: OptionKey) {
	const meanings = new Set(
		helpOrder.map(([command]) => flagMeaning(key, command)),
	);

	return (
		meanings.size === 1 &&
		helpOrder.every(([command]) => flagApplies(key, command))
	);
}

export function helpSections(): ReadonlyArray<HelpSection> {
	return [
		{
			title: "Global options",
			command: "create",
			keys: optionKeys.filter(isGlobal),
		},
		...helpOrder.map(([command, title]) => ({
			title,
			command,
			keys: optionKeys.filter(
				(key) => !isGlobal(key) && flagApplies(key, command),
			),
		})),
	];
}

interface HelpEntry {
	label: string;
	rawLen: number;
	description: string;
}

const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
function visibleLength(value: string): number {
	return value.replace(ansiPattern, "").length;
}

function buildCommandEntries(): HelpEntry[] {
	const entries: HelpEntry[] = [];
	for (const [name, cmd] of Object.entries<SubcommandDef>(subcommands)) {
		const label = cmd.default ? "forge [create]" : `forge ${name}`;
		const command = color.bold(color.cyan(label));
		if (cmd.arg)
			entries.push({
				label: `${command} ${color.dim(cmd.arg)}`,
				rawLen: label.length + 1 + cmd.arg.length,
				description: cmd.description,
			});
		else
			entries.push({
				label: command,
				rawLen: label.length,
				description: cmd.description,
			});
	}

	return entries;
}

function isPlatformUnavailable(opt: CLIOption) {
	return opt.platform !== undefined && !platforms.available(opt.platform);
}

function formatFlag(
	key: OptionKey,
	opt: CLIOption,
	unavailable: boolean,
): string {
	const short =
		opt.short !== undefined
			? unavailable
				? `-${opt.short}, `
				: `${color.bold(`-${opt.short}`)}, `
			: "    ";

	const long = `--${key}`;
	const arg =
		opt.type === "string"
			? unavailable
				? " <value>"
				: color.dim(" <value>")
			: "";

	const soon = unavailable ? color.dim(" (soon)") : "";
	return `${short}${unavailable ? long : color.bold(long)}${arg}${soon}`;
}

function flagLength(key: OptionKey, opt: CLIOption): number {
	return visibleLength(formatFlag(key, opt, isPlatformUnavailable(opt)));
}

function formatChoices(opt: CLIOption, unavailable: boolean): string {
	const choices: Choices<string> | undefined = opt.choices;
	if (choices === undefined) return "";

	const none =
		opt.none === true ? [unavailable ? "None" : color.white("None")] : [];

	return [
		...choices.ids.map((id) =>
			unavailable
				? choices.label(id)
				: choices.available(id)
					? color.white(choices.label(id))
					: color.dim(`${choices.label(id)} (soon)`),
		),
		...none,
	].join(unavailable ? " \u00b7 " : color.dim(" \u00b7 "));
}

export function printHelp() {
	const commandEntries = buildCommandEntries();
	const sections = helpSections();
	const allKeys = sections.flatMap((section) => section.keys);

	const maxLen = Math.max(
		...allKeys.flatMap((key) => {
			const opt = options[key];
			return opt === undefined ? [] : [flagLength(key, opt)];
		}),
		...commandEntries.map((c) => c.rawLen),
	);

	const lines = [
		`  ${color.bold(color.red("Usage:"))} ${color.bold("forge")} ${color.dim("[command] [options]")}`,
		"",
		`  ${color.bold(color.cyan("Commands"))}`,
	];

	for (const entry of commandEntries) {
		const padding = " ".repeat(maxLen - entry.rawLen + 4);
		lines.push(`    ${entry.label}${padding}${color.dim(entry.description)}`);
	}

	for (const section of sections) {
		lines.push("", `  ${color.bold(color.cyan(section.title))}`);

		for (const key of section.keys) {
			const opt = options[key];
			if (opt === undefined) continue;

			const unavailable = isPlatformUnavailable(opt);
			const flag = formatFlag(key, opt, unavailable);
			const len = flagLength(key, opt);
			const padding = " ".repeat(maxLen - len + 4);

			const description = flagMeaning(key, section.command);

			const choices = formatChoices(opt, unavailable);
			const [summary, detail] =
				description === undefined
					? [choices, ""]
					: [color.dim(description), choices];

			const rows = [`    ${flag}${padding}${summary}`];
			if (detail !== "") rows.push(`${" ".repeat(maxLen + 8)}${detail}`);
			lines.push(...rows.map((row) => (unavailable ? color.dim(row) : row)));
		}
	}

	lines.push(
		"",
		`  ${color.bold(color.cyan("Examples"))}`,
		`    ${color.bold("forge list")} ${color.dim("auth")}`,
		`    ${color.bold("forge info")} ${color.dim("drizzle")}`,
		`    ${color.bold("forge add")} ${color.dim("trpc")}`,
		`    ${color.bold("forge create")} ${color.dim("--web tanstack-router --web admin=nextjs+client")}`,
	);

	log.message(`${lines.join("\n")}\n`);
}
