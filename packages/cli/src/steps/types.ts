import { type CreateKey, createConfigSchema } from "@ryuugg/generators";
import { Schema, type Types } from "effect";

export const SKIP = Symbol.for("forge:skip");
export type Skip = typeof SKIP;

export const answerSchema = Schema.Struct({
	...createConfigSchema.fields,
	dependenciesInstalled: Schema.optionalKey(Schema.Boolean),
});

export type PartialConfig = Types.Mutable<typeof answerSchema.Type>;

export type StepGroup =
	| "intro"
	| "project"
	| "platforms"
	| "backend"
	| "data"
	| "auth"
	| "style"
	| "addons"
	| "generate"
	| "outro";

export interface Step {
	id: string;
	group: StepGroup;
	configKey: CreateKey | null;
	answers?: ReadonlyArray<CreateKey>;
	flags?: ReadonlyArray<string>;
	dependencies?: string[];
	shouldRun: (config: PartialConfig) => boolean;
	validate?: (value: unknown, config: PartialConfig) => void | Promise<void>;
	decide?: (config: PartialConfig) => Promise<PartialConfig>;
	execute: (config: PartialConfig) => Promise<unknown>;
}

export function defineStep<TOutput>(step: {
	id: string;
	group: StepGroup;
	configKey: CreateKey | null;
	answers?: ReadonlyArray<CreateKey>;
	flags?: ReadonlyArray<string>;
	dependencies?: string[];
	shouldRun: (config: PartialConfig) => boolean;
	validate?: (value: unknown, config: PartialConfig) => void | Promise<void>;
	decide?: (config: PartialConfig) => Promise<PartialConfig>;
	execute: (config: PartialConfig) => Promise<TOutput | Skip | undefined>;
}): Step {
	return step;
}
