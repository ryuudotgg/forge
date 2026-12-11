import { Result, Schema } from "effect";
import { options } from "./cli";
import {
	assembleSchema,
	type Config,
	invalidConfigMessage,
} from "./config/schema";
import { fail } from "./outcome";
import { InputMissing } from "./prompt";
import { activeRun } from "./run";
import type { PartialConfig, Step } from "./steps/types";
import { SKIP } from "./steps/types";
import { listOr } from "./utils/list";

export interface OrchestratorOptions {
	interactive: boolean;
	initialConfig: PartialConfig;
}

function stepFlags(step: Step): ReadonlyArray<string> {
	if (step.flags !== undefined) return step.flags;

	const keys = [
		...(step.configKey === null ? [] : [step.configKey ?? step.id]),
		...Object.keys(step.schemaShape ?? {}),
	];

	return Object.entries(options).flatMap(([flag, option]) =>
		"configKey" in option && keys.includes(option.configKey)
			? [`--${flag}`]
			: [],
	);
}

function settingKey(step: Step) {
	return step.configKey ?? Object.keys(step.schemaShape ?? {})[0] ?? step.id;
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

export async function orchestrate(
	steps: Step[],
	options: OrchestratorOptions,
): Promise<Config> {
	const { interactive } = options;
	const config: PartialConfig = { ...options.initialConfig };

	const runSteps = async (stepsToRun: Step[]) => {
		for (const step of stepsToRun) {
			if (!step.shouldRun(config)) continue;

			const key = step.configKey === null ? null : (step.configKey ?? step.id);
			if (key !== null && key in config && config[key] !== undefined) {
				await step.validate?.(config[key], config);
				continue;
			}

			if (key === null && step.schemaShape) {
				const shapeKeys = Object.keys(step.schemaShape);
				if (shapeKeys.every((k) => k in config && config[k] !== undefined))
					continue;
			}

			const result = await refusingInput(step, () =>
				step.execute(config, interactive),
			);

			if (result === SKIP || result === undefined) continue;

			if (key === null) Object.assign(config, result);
			else config[key] = result;
		}
	};

	const decodeConfig = () => {
		const schema = assembleSchema(steps);
		const result = Schema.decodeResult(schema)(config);
		if (Result.isFailure(result))
			throw new Error(invalidConfigMessage(result.failure, config));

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
			Object.assign(
				config,
				await refusingInput(step, () => decide(config, interactive)),
			);
	}

	await runSteps(sideEffectingSteps);

	return decodedConfig;
}
