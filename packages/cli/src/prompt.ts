import {
	type ConfirmOptions,
	confirm as clackConfirm,
	multiselect as clackMultiselect,
	select as clackSelect,
	text as clackText,
	isCancel,
	type MultiSelectOptions,
	type SelectOptions,
	type TextOptions,
} from "@clack/prompts";
import { Schema } from "effect";
import { activeRun } from "./run";
import { cancel } from "./utils/cancel";

export class InputMissing extends Schema.TaggedError<InputMissing>()(
	"InputMissing",
	{
		question: Schema.String,
		hasDefault: Schema.Boolean,
		reason: Schema.optional(Schema.String),
	},
) {}

type Answer<Value> =
	| { readonly ok: true; readonly value: Value }
	| { readonly ok: false; readonly reason?: string };

function asked<Value>(value: Value | symbol): Value {
	if (isCancel(value) || typeof value === "symbol") return cancel();
	return value;
}

async function answer<Value>(
	question: string,
	ask: () => Promise<Value | symbol>,
	enter: () => Promise<Answer<Value>>,
): Promise<Value> {
	const run = activeRun();
	if (run.prompts === "ask") return asked(await ask());

	const pressed = await enter();
	if (run.prompts === "refuse" || !pressed.ok)
		throw new InputMissing({
			question,
			hasDefault: pressed.ok,
			...(pressed.ok || pressed.reason === undefined
				? {}
				: { reason: pressed.reason }),
		});

	// Steps re-ask in a loop when the answer is unavailable, so a second
	// default answer to one question would spin forever.
	if (run.answered.has(question))
		throw new InputMissing({ question, hasDefault: false });

	run.answered.add(question);
	return pressed.value;
}

function found<Value>(value: Value | undefined): Answer<Value> {
	return value === undefined ? { ok: false } : { ok: true, value };
}

export function select<Value>(options: SelectOptions<Value>): Promise<Value> {
	return answer<Value>(
		options.message,
		() => clackSelect(options),
		async () =>
			found(
				options.initialValue ??
					options.options.find((option) => option.disabled !== true)?.value,
			),
	);
}

export function multiselect<Value>(
	options: MultiSelectOptions<Value>,
): Promise<Value[]> {
	return answer<Value[]>(
		options.message,
		() => clackMultiselect(options),
		async () => {
			const values = options.initialValues ?? [];
			return values.length === 0 && options.required !== false
				? { ok: false }
				: { ok: true, value: [...values] };
		},
	);
}

export function confirm(options: ConfirmOptions): Promise<boolean> {
	return answer<boolean>(
		options.message,
		() => clackConfirm(options),
		async () => ({ ok: true, value: options.initialValue ?? true }),
	);
}

export function text(options: TextOptions): Promise<string> {
	return answer<string>(
		options.message,
		() => clackText(options),
		async () => {
			const value = options.initialValue ?? options.defaultValue;
			if (value === undefined) return { ok: false };

			const issue =
				typeof options.validate === "function"
					? await options.validate(value)
					: undefined;

			if (issue === undefined) return { ok: true, value };

			return {
				ok: false,
				reason: issue instanceof Error ? issue.message : issue,
			};
		},
	);
}
