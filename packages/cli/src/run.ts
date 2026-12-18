import type { AddonDetails, ApplyPreview, PlannedMove } from "@ryuugg/core";
import type { RunMode } from "./cli";

export type PromptPolicy = "ask" | "default" | "refuse";

export interface Conflict {
	readonly path: string;
	readonly key: string;
	readonly base: unknown;
	readonly user: unknown;
	readonly forge: unknown;
}

export interface Refusal {
	readonly path: string;
	readonly reason: string;
	readonly resolvedBy: ReadonlyArray<string>;
}

export type Ending =
	| { readonly status: "error"; readonly message: string }
	| {
			readonly status: "refused";
			readonly message: string;
			readonly conflicts: ReadonlyArray<Conflict>;
			readonly refusals: ReadonlyArray<Refusal>;
	  }
	| {
			readonly status: "preview";
			readonly message: string;
			readonly changes: ApplyPreview;
			readonly next: string | null;
	  };

export interface RunReport {
	addon?: AddonDetails;
	detached?: readonly string[];
	readonly written: Set<string>;
	readonly removed: Set<string>;
	readonly moved: Array<PlannedMove>;
	message: string | undefined;
	next: string | undefined;
	softFailure: string | undefined;
	ending: Ending | undefined;
}

export interface RunContext {
	readonly mode: RunMode;
	readonly prompts: PromptPolicy;
	readonly json: boolean;
	readonly report: RunReport;
	readonly answered: Set<string>;
}

export function runContext(
	mode: RunMode = "apply",
	prompts: PromptPolicy = "ask",
	json = false,
): RunContext {
	return {
		mode,
		prompts,
		json,
		report: {
			written: new Set(),
			removed: new Set(),
			moved: [],
			message: undefined,
			next: undefined,
			softFailure: undefined,
			ending: undefined,
		},
		answered: new Set(),
	};
}

let active = runContext();
export function startRun(context: RunContext) {
	active = context;
}

export function endRun() {
	active = runContext();
}

export function activeRun(): RunContext {
	return active;
}

export function runMode(): RunMode {
	return active.mode;
}

export function terminalAttached(): boolean {
	return (
		process.stdin.isTTY === true &&
		process.stdout.isTTY === true &&
		!process.env.CI
	);
}

export function promptPolicyOf(
	command: string,
	values: {
		readonly json?: unknown;
		readonly yes?: unknown;
		readonly config?: unknown;
	},
	terminal: boolean,
): PromptPolicy {
	const defaults =
		command === "create" &&
		(values.yes === true || values.config !== undefined);

	if (defaults) return "default";
	return terminal && values.json !== true ? "ask" : "refuse";
}

export function asks(): boolean {
	return active.prompts === "ask";
}
