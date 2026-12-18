import { parseArgs } from "node:util";
import {
	type CreateKey,
	configField,
	createKeys,
	type Platform,
} from "@ryuugg/generators";
import {
	type ParsedValues,
	type SubcommandDef,
	subcommands,
} from "./commands/registry";
import type { Choices } from "./utils/choices";
import { listAnd, listOr } from "./utils/list";

export type CommandName = keyof typeof subcommands;

export type RunMode = "apply" | "preview" | "check" | "diff";

export interface CLIOption {
	type: "string" | "boolean";
	appliesTo: Partial<Record<CommandName, string | true>>;
	choices?: Choices<string>;

	short?: string;
	configKey?: CreateKey;
	platform?: Platform;
	multiple?: boolean;
	none?: boolean;
}

export const commandNames = Object.keys(subcommands).filter(
	(name): name is CommandName => Object.hasOwn(subcommands, name),
);

function everyCommand(description: string) {
	return Object.fromEntries(
		commandNames.map((command) => [command, description]),
	);
}

function lifecycle(description: string) {
	return { add: description, remove: description, update: description };
}

export function decodeChoice<Id extends string>(
	table: Choices<Id>,
	value: unknown,
	source: { flag: string } | { configKey: string },
	none = false,
): Id {
	const id = table.normalize(value);
	const choices = listOr.format([
		...table.ids
			.filter((choice) => table.available(choice))
			.map((choice) => table.label(choice)),
		...(none ? ["none"] : []),
	]);

	if (id === undefined)
		throw new Error(
			"flag" in source
				? `${source.flag} takes ${choices}, not ${JSON.stringify(value)}.`
				: `Your config file sets ${JSON.stringify(source.configKey)} to ${JSON.stringify(value)}, but it takes ${choices}.`,
		);

	if (!table.available(id)) {
		const name =
			"flag" in source
				? source.flag
				: `${JSON.stringify(source.configKey)} in your config file`;

		throw new Error(
			`We don't support ${table.label(id)} for ${name} yet, so pick ${choices}.`,
		);
	}

	return id;
}

export type OptionKey = string;

const resultJson =
	"Print one version 1 result envelope and never ask; fields are added only.";

const leadingOptions = {
	help: {
		type: "boolean",
		short: "h",
		appliesTo: everyCommand("You're looking at it!"),
	},
	version: {
		type: "boolean",
		short: "v",
		appliesTo: everyCommand("Returns the current version of Forge."),
	},

	kind: {
		type: "string",
		appliesTo: {
			list: "Filter the catalog by addon, framework, or template.",
		},
	},

	config: {
		type: "string",
		short: "c",
		appliesTo: {
			create: "Use a JSON Config File.",
			init: "Read the required module mapping from a JSON file.",
		},
	},
} as const satisfies Record<string, CLIOption>;

const sharedOptions: Readonly<Record<string, Partial<CLIOption["appliesTo"]>>> =
	{
		name: {
			add: "Name the web app that forge add <framework> creates.",
		},
		"no-install": {
			add: "Skip the install and reformat when the addon replaces your linter.",
		},
	};

const trailingOptions = {
	from: {
		type: "string",
		appliesTo: { add: "Import a local descriptor or npm:@scope/name@1.0.0." },
	},
	sha256: {
		type: "string",
		appliesTo: {
			add: "Confirm the SHA-256 of the descriptor passed to --from.",
		},
	},
	replace: {
		type: "boolean",
		appliesTo: {
			add: "Replace a previously imported addon with the confirmed descriptor.",
		},
	},
	client: {
		type: "boolean",
		appliesTo: {
			add: "Mark the web app that forge add <framework> creates as an API client.",
		},
	},

	"keep-user": {
		type: "boolean",
		appliesTo: lifecycle("Keep your values when resolving conflicts."),
	},

	"accept-forge": {
		type: "boolean",
		appliesTo: lifecycle("Take Forge's values when resolving conflicts."),
	},

	"dry-run": {
		type: "boolean",
		appliesTo: {
			...lifecycle(
				"Print the files this would write, remove, and move, and change nothing.",
			),
			detach: "Preview the ownership change without writing files.",
			init: "Preview the Forge state files without writing them.",
		},
	},

	only: {
		type: "string",
		multiple: true,
		appliesTo: {
			update:
				"Update an installed addon by ID across all its targets. Repeat --only to select more addons.",
		},
	},

	diff: {
		type: "boolean",
		appliesTo: {
			update:
				"Preview safe text changes as a unified patch without writing files.",
		},
	},

	check: {
		type: "boolean",
		appliesTo: {
			update:
				"Exit 2 when an update would change your files, and change nothing.",
		},
	},

	yes: {
		type: "boolean",
		appliesTo: {
			create: "Never ask. Take the default for every value you don't pass.",
			add: "Never ask for a web app name. Stop when --name is missing.",
			remove:
				"Never ask which one you mean. Take the web app over an addon of the same name, and stop when several web apps match.",
		},
	},

	"env-file": {
		type: "string",
		appliesTo: {
			doctor: "Read a project env file. Process values take precedence.",
		},
	},

	json: {
		type: "boolean",
		appliesTo: {
			create: resultJson,
			init: resultJson,
			add: resultJson,
			remove: resultJson,
			update: resultJson,
			detach: resultJson,
			list: "Print stable version 1 JSON; fields are added only.",
			info: "Print stable version 1 JSON; fields are added only.",
			doctor: "Print version 1 JSON findings.",
			inspect: "Print stable version 1 JSON. Fields are added only.",
		},
	},
} as const satisfies Record<string, CLIOption>;

function configFlagOptions(): Record<string, CLIOption> {
	const flags: Record<string, CLIOption> = {};
	for (const key of createKeys) {
		const { flag, choices, description, none } = configField(key);
		if (flag === undefined) continue;

		const usage = flag.help ?? (choices === undefined ? description : true);
		flags[flag.name] = {
			type: flag.negated === true ? "boolean" : "string",
			configKey: key,
			appliesTo: { create: usage, ...sharedOptions[flag.name] },
			...(choices === undefined || flag.negated === true ? {} : { choices }),
			...(flag.platform === undefined ? {} : { platform: flag.platform }),
			...(flag.multiple === true ? { multiple: true } : {}),
			...(none === "word" ? { none: true } : {}),
		};
	}

	return flags;
}

export const options: Readonly<Record<string, CLIOption>> = {
	...leadingOptions,
	...configFlagOptions(),
	...trailingOptions,
};

export const optionKeys: ReadonlyArray<OptionKey> = Object.keys(options);

export function flagApplies(key: OptionKey, command: CommandName): boolean {
	const option = options[key];
	return option !== undefined && Object.hasOwn(option.appliesTo, command);
}

export function flagMeaning(
	key: OptionKey,
	command: CommandName,
): string | undefined {
	const use = options[key]?.appliesTo[command];
	return typeof use === "string" ? use : undefined;
}

export function getParseArgsOptions(): Record<
	string,
	{ type: "string" | "boolean"; short?: string; multiple: boolean }
> {
	const result: Record<
		string,
		{ type: "string" | "boolean"; short?: string; multiple: boolean }
	> = {};

	for (const [key, def] of Object.entries<CLIOption>(options)) {
		const entry: {
			type: "string" | "boolean";
			short?: string;
			multiple: boolean;
		} = {
			multiple: def.multiple ?? false,
			type: def.type,
		};

		if (def.short) entry.short = def.short;
		result[key] = entry;
	}

	return result;
}

const multipleOptionKeys = new Set(
	Object.entries<CLIOption>(options)
		.filter(([, option]) => option.multiple === true)
		.map(([key]) => key),
);

export function isParsedValues(values: unknown): values is ParsedValues {
	if (typeof values !== "object" || values === null) return false;
	return Object.entries(values).every(
		([key, value]) =>
			typeof value === "string" ||
			typeof value === "boolean" ||
			(multipleOptionKeys.has(key) &&
				Array.isArray(value) &&
				value.every((entry: unknown) => typeof entry === "string")),
	);
}

export function validateParsedArgs(parsed: {
	readonly positionals: string[];
	readonly values: unknown;
}): {
	positionals: string[];
	values: ParsedValues;
} {
	if (!isParsedValues(parsed.values))
		throw new Error(
			"CLI Args Invalid: option values must be strings or booleans.",
		);

	return { positionals: parsed.positionals, values: parsed.values };
}

export function parseCliArgs(args: readonly string[]): {
	positionals: string[];
	values: ParsedValues;
} {
	const parsed = parseArgs({
		options: getParseArgsOptions(),
		allowPositionals: true,
		args,
		strict: true,
	});

	return validateParsedArgs(parsed);
}

export function findOptionMissingValue(
	args: readonly string[],
): string | undefined {
	const parseOptions = getParseArgsOptions();
	const { tokens } = parseArgs({
		options: parseOptions,
		allowPositionals: true,
		args,
		strict: false,
		tokens: true,
	});

	for (const token of tokens) {
		if (token.kind !== "option" || parseOptions[token.name]?.type !== "string")
			continue;

		if (
			token.value === undefined ||
			(token.value.startsWith("-") && token.inlineValue === false)
		)
			return token.rawName;
	}

	return undefined;
}

const removedOptions = {
	preset: { type: "string", short: "p", multiple: false },
} as const;

export function looseInvocation(args: readonly string[]): {
	readonly command: string | undefined;
	readonly json: boolean;
	readonly preset: boolean;
} {
	const { tokens } = parseArgs({
		options: { ...getParseArgsOptions(), ...removedOptions },
		allowPositionals: true,
		args,
		strict: false,
		tokens: true,
	});

	const terminator = args.indexOf("--");
	return {
		command: tokens.find((token) => token.kind === "positional")?.value,
		preset: tokens.some(
			(token) => token.kind === "option" && token.name === "preset",
		),
		json:
			args
				.slice(0, terminator === -1 ? undefined : terminator)
				.includes("--json") ||
			tokens.some((token) => token.kind === "option" && token.name === "json"),
	};
}

const exclusiveFlags = [
	["keep-user", "accept-forge"],
	["check", "dry-run"],
	["check", "diff"],
] as const satisfies ReadonlyArray<
	readonly [keyof typeof trailingOptions, keyof typeof trailingOptions]
>;

export function isCommandName(name: string): name is CommandName {
	return commandNames.some((command) => command === name);
}

function givenFlags(values: ParsedValues): ReadonlyArray<OptionKey> {
	return optionKeys.filter((key) => values[key] !== undefined);
}

export function flagIssue(
	command: CommandName,
	values: ParsedValues,
): string | undefined {
	const given = givenFlags(values);
	const stray = given.filter((key) => !flagApplies(key, command));
	const [only] = stray;
	if (only !== undefined) {
		const refusal = `forge ${command} doesn't take ${listOr.format(stray.map((key) => `--${key}`))}.`;
		if (stray.length > 1)
			return `${refusal} Run forge --help to see each command's flags.`;

		const owners = commandNames
			.filter((owner) => flagApplies(only, owner))
			.map((owner) => `forge ${owner}`);

		return `${refusal} That flag is for ${listAnd.format(owners)}.`;
	}

	if (
		(values.sha256 !== undefined || values.replace === true) &&
		values.from === undefined
	)
		return "Use --sha256 and --replace only with --from.";

	if (
		values.from !== undefined &&
		(values.name !== undefined ||
			values.client ||
			values["keep-user"] ||
			values["accept-forge"])
	)
		return "Use --from without web app or conflict resolution flags.";

	const clash = exclusiveFlags.find(
		([left, right]) => given.includes(left) && given.includes(right),
	);

	return clash === undefined
		? undefined
		: `You can't use --${clash[0]} and --${clash[1]} together.`;
}

export function runModeOf(values: ParsedValues): RunMode {
	if (values.diff === true) return "diff";
	if (values.check === true) return "check";
	return values["dry-run"] === true ? "preview" : "apply";
}

export function isUnknownCommand(
	subcommand: string | undefined,
	command: SubcommandDef | undefined,
): boolean {
	return subcommand !== undefined && command === undefined;
}
