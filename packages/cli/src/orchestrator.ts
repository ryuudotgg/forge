import type { CreateConfig, CreateKey } from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { options } from "./cli";
import type { GivenConfig } from "./config/input";
import { configSchema, invalidConfigMessage } from "./config/schema";
import { fail } from "./outcome";
import { InputMissing } from "./prompt";
import { activeRun } from "./run";
import {
	answerSchema,
	type PartialConfig,
	SKIP,
	type Step,
} from "./steps/types";
import { listOr } from "./utils/list";

function stepKeys(step: Step): ReadonlyArray<CreateKey> {
	return step.configKey === null ? (step.answers ?? []) : [step.configKey];
}

function stepFlags(step: Step): ReadonlyArray<string> {
	if (step.flags !== undefined) return step.flags;

	const keys: ReadonlyArray<string> = stepKeys(step);
	return Object.entries(options).flatMap(([flag, option]) =>
		option.configKey !== undefined && keys.includes(option.configKey)
			? [`--${flag}`]
			: [],
	);
}

function settingKey(step: Step) {
	return stepKeys(step)[0] ?? step.id;
}

export function missingInputSentence(step: Step, missing: InputMissing) {
	const flags = stepFlags(step);
	if (missing.reason !== undefined)
		return flags.length === 0
			? missing.reason
			: `${missing.reason} Pass ${listOr.format(flags)} to choose.`;

	const run = activeRun();
	const subject = run.json
		? `--json never asks "${missing.question}"`
		: run.prompts === "default"
			? `There's no default answer to "${missing.question}"`
			: `There's no terminal to answer "${missing.question}"`;

	const config = `set ${JSON.stringify(settingKey(step))} in a --config file`;
	const offersDefault = run.prompts === "refuse" && missing.hasDefault;
	if (flags.length > 0)
		return offersDefault
			? `${subject}, so pass ${listOr.format(flags)}, or --yes to take the default.`
			: `${subject}, so pass ${listOr.format(flags)}.`;

	return offersDefault
		? `${subject}, so pass --yes to take the default or ${config}.`
		: `${subject}, so ${config}.`;
}

async function refusingInput<A>(step: Step, ask: () => Promise<A>) {
	try {
		return await ask();
	} catch (error) {
		if (error instanceof InputMissing) fail(missingInputSentence(step, error));
		throw error;
	}
}

function answered(step: Step, result: unknown): PartialConfig {
	const patch = step.configKey === null ? result : { [step.configKey]: result };

	const decoded = Schema.decodeUnknownResult(answerSchema)(patch, {
		onExcessProperty: "error",
	});

	if (Result.isFailure(decoded))
		throw new Error(
			invalidConfigMessage(
				decoded.failure,
				step.configKey === null ? {} : { [step.configKey]: result },
			),
		);

	return { ...decoded.success };
}

export async function orchestrate(
	steps: ReadonlyArray<Step>,
	input: GivenConfig,
): Promise<CreateConfig> {
	const config: PartialConfig = { ...input.values };
	const given = (key: CreateKey) =>
		input.nones.has(key) || config[key] !== undefined;

	const runSteps = async (stepsToRun: ReadonlyArray<Step>) => {
		for (const step of stepsToRun) {
			if (!step.shouldRun(config)) continue;

			const keys = stepKeys(step);
			if (keys.length > 0 && keys.every(given)) {
				const value =
					step.configKey === null ? undefined : config[step.configKey];

				if (value !== undefined) await step.validate?.(value, config);
				continue;
			}

			const result = await refusingInput(step, () => step.execute(config));
			if (result === SKIP || result === undefined) continue;

			Object.assign(config, answered(step, result));
		}
	};

	const decodeConfig = () => {
		const result = Schema.decodeResult(configSchema)(config);
		if (Result.isFailure(result))
			throw new Error(invalidConfigMessage(result.failure, { ...config }));

		return result.success;
	};

	const sideEffectingStepIds = new Set([
		"generate",
		"installDeps",
		"gitInit",
		"outro",
	]);

	const preSideEffectSteps = steps.filter(
		(step) => !sideEffectingStepIds.has(step.id),
	);

	const sideEffectingSteps = steps.filter((step) =>
		sideEffectingStepIds.has(step.id),
	);

	await runSteps(preSideEffectSteps);

	const decodedConfig = decodeConfig();
	Object.assign(config, decodedConfig);

	for (const step of steps) {
		const decide = step.decide;
		if (decide !== undefined && step.shouldRun(config))
			Object.assign(config, await refusingInput(step, () => decide(config)));
	}

	await runSteps(sideEffectingSteps);

	return decodedConfig;
}
