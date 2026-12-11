import { parseArgs } from "node:util";
import { packageManagers } from "@ryuugg/core";
import type { Platform } from "@ryuugg/generators";
import {
	authenticationProviders,
	backends,
	catalogs,
	databaseProviders,
	databases,
	desktopFrameworks,
	emailProviders,
	linters,
	mobileFrameworks,
	nativeStyleFrameworks,
	orms,
	projectRuntimes,
	rpcProviders,
	styleFrameworks,
	type WebAppConfig,
	type WebFramework,
	webFrameworks,
} from "@ryuugg/generators";
import { Result, Schema } from "effect";
import {
	type ParsedValues,
	type SubcommandDef,
	subcommands,
} from "./commands/registry";
import {
	firstPartyAddonIds,
	webAppNameIssue,
	webAppNameRuleIssue,
	webAppsIssueMessage,
	webAppsSchema,
} from "./steps/platforms/web-apps";
import type { PartialConfig } from "./steps/types";
import type { Choices } from "./utils/choices";
import { listAnd, listOr } from "./utils/list";

export type CommandName = keyof typeof subcommands;

export type RunMode = "apply" | "preview" | "check";

interface CLIOption {
	type: "string" | "boolean";
	appliesTo: Partial<Record<CommandName, string | true>>;
	choices?: Choices<string>;

	short?: string;
	configKey?: string;
	platform?: Platform;
	multiple?: boolean;
}

const commandNames = Object.keys(subcommands).filter(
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

function environmentChoices(
	values: Readonly<Record<string, { readonly displayName: string }>>,
): Choices<string> {
	const fold = (value: string) => value.normalize("NFKC").toLowerCase();
	const byValue = new Map<string, string>();
	for (const [key, { displayName }] of Object.entries(values)) {
		byValue.set(fold(key), displayName);
		byValue.set(fold(displayName), displayName);
	}

	return {
		ids: Object.values(values).map(({ displayName }) => displayName),
		available: () => true,
		label: (id) => id,
		normalize: (value) =>
			typeof value === "string" ? byValue.get(fold(value)) : undefined,
	};
}

export function decodeChoice<Id extends string>(
	table: Choices<Id>,
	value: unknown,
	source: { flag: string } | { configKey: string },
): Id {
	const id = table.normalize(value);
	const choices = listOr.format(
		table.ids
			.filter((choice) => table.available(choice))
			.map((choice) => table.label(choice)),
	);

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

export type OptionKey = keyof typeof options;

const resultJson =
	"Print one version 1 result envelope and never ask; fields are added only.";

export const options = {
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
		appliesTo: { create: "Use a JSON Config File." },
	},

	preset: {
		type: "string",
		short: "p",
		appliesTo: { create: "Start from a named preset configuration." },
	},

	name: {
		type: "string",
		configKey: "name",
		appliesTo: {
			create: "A name for the project.",
			add: "Name the web app that forge add <framework> creates.",
		},
	},
	client: {
		type: "boolean",
		appliesTo: {
			add: "Mark the web app that forge add <framework> creates as an API client.",
		},
	},

	path: {
		type: "string",
		configKey: "path",
		appliesTo: { create: "Where you want the project to be created." },
	},

	runtime: {
		type: "string",
		choices: projectRuntimes,
		configKey: "runtime",
		appliesTo: { create: true },
	},

	"package-manager": {
		type: "string",
		choices: environmentChoices(packageManagers),
		configKey: "packageManager",
		appliesTo: { create: true },
	},

	catalogs: {
		type: "string",
		choices: catalogs,
		configKey: "catalogs",
		appliesTo: { create: true },
	},

	linter: {
		type: "string",
		choices: linters,
		configKey: "linter",
		appliesTo: { create: true },
	},

	web: {
		type: "string",
		multiple: true,
		choices: webFrameworks,
		configKey: "web",
		appliesTo: {
			create:
				"Repeat per app: framework, name=framework, or name=framework+client.",
		},
	},

	"web-name": {
		type: "string",
		configKey: "webName",
		appliesTo: { create: "Name the primary web app. Defaults to web." },
	},

	desktop: {
		type: "string",
		choices: desktopFrameworks,
		configKey: "desktop",
		platform: "desktop",
		appliesTo: { create: true },
	},

	mobile: {
		type: "string",
		choices: mobileFrameworks,
		configKey: "mobile",
		platform: "mobile",
		appliesTo: { create: true },
	},

	backend: {
		type: "string",
		choices: backends,
		configKey: "backend",
		appliesTo: { create: true },
	},

	rpc: {
		type: "string",
		choices: rpcProviders,
		configKey: "rpc",
		appliesTo: { create: true },
	},

	database: {
		type: "string",
		choices: databases,
		configKey: "database",
		appliesTo: { create: true },
	},

	orm: {
		type: "string",
		choices: orms,
		configKey: "orm",
		appliesTo: { create: true },
	},

	auth: {
		type: "string",
		choices: authenticationProviders,
		configKey: "authentication",
		appliesTo: { create: true },
	},
	email: {
		type: "string",
		choices: emailProviders,
		configKey: "emailProvider",
		appliesTo: { create: true },
	},

	"database-provider": {
		type: "string",
		choices: databaseProviders,
		configKey: "databaseProvider",
		appliesTo: { create: true },
	},

	style: {
		type: "string",
		choices: styleFrameworks,
		configKey: "style",
		appliesTo: { create: true },
	},

	"native-style": {
		type: "string",
		choices: nativeStyleFrameworks,
		configKey: "nativeStyleFramework",
		platform: "mobile",
		appliesTo: { create: true },
	},

	"no-install": {
		type: "boolean",
		appliesTo: {
			create: "Do not install dependencies.",
			add: "Skip the install and reformat when the addon replaces your linter.",
		},
	},

	"no-git": {
		type: "boolean",
		appliesTo: { create: "Do not initialize a Git repository." },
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
		appliesTo: lifecycle(
			"Print the files this would write, remove, and move, and change nothing.",
		),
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

	json: {
		type: "boolean",
		appliesTo: {
			create: resultJson,
			add: resultJson,
			remove: resultJson,
			update: resultJson,
			list: "Print stable version 1 JSON; fields are added only.",
			info: "Print stable version 1 JSON; fields are added only.",
		},
	},
} as const satisfies Record<string, CLIOption>;

export const optionKeys = Object.keys(options).filter((key): key is OptionKey =>
	Object.hasOwn(options, key),
);

export function flagApplies(key: OptionKey, command: CommandName): boolean {
	return Object.hasOwn(options[key].appliesTo, command);
}

export function flagMeaning(
	key: OptionKey,
	command: CommandName,
): string | undefined {
	const uses: CLIOption["appliesTo"] = options[key].appliesTo;
	const use = uses[command];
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

export function looseInvocation(args: readonly string[]): {
	readonly command: string | undefined;
	readonly json: boolean;
} {
	const { tokens } = parseArgs({
		options: getParseArgsOptions(),
		allowPositionals: true,
		args,
		strict: false,
		tokens: true,
	});

	const terminator = args.indexOf("--");
	return {
		command: tokens.find((token) => token.kind === "positional")?.value,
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
] as const satisfies ReadonlyArray<readonly [OptionKey, OptionKey]>;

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

	const clash = exclusiveFlags.find(
		([left, right]) => given.includes(left) && given.includes(right),
	);

	return clash === undefined
		? undefined
		: `You can't use --${clash[0]} and --${clash[1]} together.`;
}

export function runModeOf(values: ParsedValues): RunMode {
	if (values.check === true) return "check";
	return values["dry-run"] === true ? "preview" : "apply";
}

export function isUnknownCommand(
	subcommand: string | undefined,
	command: SubcommandDef | undefined,
): boolean {
	return subcommand !== undefined && command === undefined;
}

const clientSuffix = "+client";

function webFlagFramework(framework: string): WebFramework {
	return decodeChoice(webFrameworks, framework, { flag: "--web" });
}

function webFlagOverrides(entries: ReadonlyArray<string>): PartialConfig {
	const primaries: string[] = [];
	const apps: WebAppConfig[] = [];
	for (const entry of entries) {
		if (entry === "")
			throw new Error("--web needs a framework, like --web nextjs.");

		const separator = entry.indexOf("=");
		if (separator === -1) {
			if (entry.endsWith(clientSuffix))
				throw new Error(
					`Only a named web app can be an API client, like admin=${entry}.`,
				);

			primaries.push(entry);
			continue;
		}

		const name = entry.slice(0, separator);
		if (name === "")
			throw new Error(
				`--web ${entry} needs a web app name before the equals sign, like admin${entry}.`,
			);

		const value = entry.slice(separator + 1);
		const client = value.endsWith(clientSuffix);
		const framework = client ? value.slice(0, -clientSuffix.length) : value;
		if (framework === "")
			throw new Error(
				`--web ${entry} needs a framework after the equals sign, like ${name}=nextjs.`,
			);

		apps.push({
			name,
			framework: webFlagFramework(framework),
			...(client ? { client: true } : {}),
		});
	}

	if (primaries.length > 1)
		throw new Error(
			`--web takes one bare framework for the primary web app, but got ${listAnd.format(primaries)}. Name the others, like admin=${primaries[1]}.`,
		);

	const primary = primaries[0];
	const web = primary === undefined ? undefined : webFlagFramework(primary);

	const result = Schema.decodeResult(webAppsSchema)(apps);
	if (Result.isFailure(result))
		throw new Error(webAppsIssueMessage(result.failure));

	const addonIds = firstPartyAddonIds();
	for (const app of result.success) {
		const issue = webAppNameIssue(app.name, addonIds);
		if (issue !== undefined) throw new Error(issue);
	}

	return {
		...(web === undefined ? {} : { web }),
		...(result.success.length === 0 ? {} : { webApps: result.success }),
	};
}

export function buildFlagOverrides(values: ParsedValues): PartialConfig {
	const overrides: PartialConfig = {};
	for (const [key, opt] of Object.entries<CLIOption>(options)) {
		const configKey = opt.configKey;
		if (!configKey) continue;

		const value = values[key];
		if (key === "web-name" && typeof value === "string") {
			const issue =
				webAppNameRuleIssue(value) ??
				webAppNameIssue(value, firstPartyAddonIds());

			if (issue !== undefined) throw new Error(issue);
		}

		if (key === "web" && value !== undefined) {
			const entries = typeof value === "string" ? [value] : value;
			if (!Array.isArray(entries))
				throw new Error(
					"CLI Args Invalid: web must contain frameworks or name=framework entries.",
				);

			Object.assign(overrides, webFlagOverrides(entries));
			continue;
		}

		if (value !== undefined)
			overrides[configKey] = opt.choices
				? decodeChoice(opt.choices, value, { flag: `--${key}` })
				: value;
	}

	return overrides;
}
