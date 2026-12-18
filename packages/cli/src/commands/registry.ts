export type ParsedValues = Record<
	string,
	string | boolean | string[] | undefined
>;

export interface SubcommandDef {
	readonly description: string;
	readonly arg?: string;
	readonly argRequired?: boolean;
	readonly default?: boolean;
	readonly locksProject?: boolean;
	readonly machineOutput?: boolean | "always";
	readonly result?: boolean;
	readonly run: (positionals: string[], values: ParsedValues) => Promise<void>;
}

export const subcommands = {
	create: {
		default: true,
		result: true,
		description: "Forge a new project from a framework, template, and addons.",
		async run(_positionals, values) {
			const { runCreate } = await import("./create");
			await runCreate(values);
		},
	},

	init: {
		description: "Map existing Next.js and Hono packages in a pnpm workspace.",
		result: true,
		async run(positionals, values) {
			const { runInit } = await import("./adoption");
			await runInit(positionals, values);
		},
	},

	update: {
		description: "Reconcile your installed addons and templates.",
		locksProject: true,
		result: true,
		async run(_positionals, values) {
			const { runUpdate, UpdateCommand } = await import("./update");
			await runUpdate(values, UpdateCommand.Default);
		},
	},

	list: {
		description: "Browse the Forge catalog.",
		arg: "[query]",
		machineOutput: true,
		async run(positionals, values) {
			const { runList } = await import("./list");
			await runList(positionals[0], values);
		},
	},

	info: {
		description: "Show details for a catalog entry.",
		arg: "<id>",
		argRequired: true,
		machineOutput: true,
		async run(positionals, values) {
			const { runInfo } = await import("./info");

			const id = positionals[0];
			if (id === undefined)
				throw new Error("Catalog Entry Missing: an id is required.");

			await runInfo(id, values);
		},
	},

	inspect: {
		description: "Show who contributes to a file and how Forge handles edits.",
		arg: "[path]",
		machineOutput: true,
		async run(positionals, values) {
			const { runInspect } = await import("./inspect");
			await runInspect(positionals, values.json === true);
		},
	},

	detach: {
		description: "Permanently stop managing one generated file.",
		arg: "<path>",
		argRequired: true,
		result: true,
		async run(positionals) {
			const { runDetach } = await import("./detach");
			await runDetach(positionals);
		},
	},

	doctor: {
		description: "Check the local project setup and suggest fixes.",
		machineOutput: true,
		async run(positionals, values) {
			if (positionals.length)
				throw new Error("Run forge doctor without positional arguments.");

			const { runDoctor } = await import("./doctor");
			const file = values["env-file"];
			await runDoctor(
				typeof file === "string" ? file : undefined,
				values.json === true,
			);
		},
	},

	add: {
		description: "Add an addon to your project.",
		locksProject: true,
		result: true,
		arg: "[addon-id]",
		async run(positionals, values) {
			const { runAdd } = await import("./add");
			await runAdd(positionals[0], values);
		},
	},

	schema: {
		description: "Print the create config as a JSON Schema.",
		machineOutput: "always",
		async run() {
			const { runSchema } = await import("./schema");
			await runSchema();
		},
	},

	remove: {
		description: "Remove an addon from your project.",
		locksProject: true,
		result: true,
		arg: "[addon-id]",
		async run(positionals, values) {
			const { runRemove } = await import("./remove");
			await runRemove(positionals[0], values);
		},
	},
} as const satisfies Record<string, SubcommandDef>;

export type SubcommandName = keyof typeof subcommands;

export function getSubcommand(name: string): SubcommandDef | undefined {
	if (Object.hasOwn(subcommands, name))
		return subcommands[name as SubcommandName];

	return undefined;
}

const found = Object.entries<SubcommandDef>(subcommands).find(
	([, cmd]) => cmd.default,
);

if (!found) throw new Error("We couldn't find a default command.");

export const defaultCommand = found;
