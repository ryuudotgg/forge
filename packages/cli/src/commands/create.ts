import { log } from "@clack/prompts";
import { platforms, webAppNamesIssue } from "@ryuugg/generators";
import {
	ConfigFileRefused,
	emptyInput,
	type GivenConfig,
	overlay,
	readConfigFile,
	readFlags,
} from "../config/input";
import { droppedValueIssue } from "../config/schema";
import { orchestrate } from "../orchestrator";
import { exitWithError, fail } from "../outcome";
import { asks } from "../run";
import { steps } from "../steps";
import {
	firstPartyAddonIds,
	webAppNameIssue,
} from "../steps/platforms/web-apps";
import type { PartialConfig } from "../steps/types";

function withImpliedPlatforms(
	input: GivenConfig,
	flags: PartialConfig,
): GivenConfig {
	const { values } = input;
	const selected = values.platforms;
	if (selected === undefined) {
		const implied = platforms.ids.filter(
			(platform) => values[platform] !== undefined,
		);

		return asks() || implied.length === 0
			? input
			: { ...input, values: { ...values, platforms: implied } };
	}

	const missing = platforms.ids.filter(
		(platform) => flags[platform] !== undefined && !selected.includes(platform),
	);

	return missing.length === 0
		? input
		: {
				...input,
				values: { ...values, platforms: [...selected, ...missing] },
			};
}

function addonNameIssue(values: PartialConfig): string | undefined {
	const addonIds = firstPartyAddonIds();
	const names = [
		...(values.webName === undefined ? [] : [values.webName]),
		...(values.webApps ?? []).map((app) => app.name),
	];

	return names
		.map((name) => webAppNameIssue(name, addonIds))
		.find((issue) => issue !== undefined);
}

function fileInput(path: string, flags: GivenConfig): GivenConfig {
	try {
		return readConfigFile(path, flags);
	} catch (error) {
		if (!(error instanceof ConfigFileRefused)) throw error;
		for (const issue of error.issues) log.error(issue);
		return exitWithError(error.issues.join(" "));
	}
}

export async function runCreate(
	values: Record<string, string | boolean | string[] | undefined>,
) {
	const flags = readFlags(values);
	const file =
		typeof values.config === "string"
			? fileInput(values.config, flags)
			: emptyInput;

	const input = withImpliedPlatforms(overlay(file, flags), flags.values);
	const issue =
		addonNameIssue(input.values) ??
		droppedValueIssue(input.values) ??
		webAppNamesIssue(input.values) ??
		(input.nones.has("database") && input.values.orm !== undefined
			? "An ORM needs a database, so pick one or leave the ORM out too."
			: undefined);

	if (issue !== undefined) fail(issue);

	await orchestrate(steps, input);
}
