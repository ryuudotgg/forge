import { readFileSync } from "node:fs";
import { log } from "@clack/prompts";
import { formatSchemaError } from "@ryuugg/core";
import { platforms, webAppNamesIssue } from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { buildFlagOverrides, decodeChoice, options } from "../cli";
import {
	acceptedConfigKeys,
	droppedValueIssue,
	uiLibraryIssue,
} from "../config/schema";
import { orchestrate } from "../orchestrator";
import { exitWithError, fail } from "../outcome";
import { presets } from "../presets";
import { asks } from "../run";
import { announcedKeyIssue, steps } from "../steps";
import { platformsSchema } from "../steps/platforms/select";
import {
	firstPartyAddonIds,
	webAppNameIssue,
	webAppNameRuleIssue,
	webAppsIssueMessage,
	webAppsSchema,
} from "../steps/platforms/web-apps";
import type { PartialConfig } from "../steps/types";
import { editDistance } from "../utils/edit-distance";
import { listOr } from "../utils/list";

function withFlagPlatforms(
	config: PartialConfig,
	overrides: PartialConfig,
	derive: boolean,
): PartialConfig {
	const selected = config.platforms;
	if (!Schema.is(platformsSchema)(selected)) {
		const flagged = platforms.ids.filter(
			(platform) => config[platform] !== undefined,
		);

		return selected !== undefined ||
			!derive ||
			!Schema.is(platformsSchema)(flagged)
			? config
			: { ...config, platforms: flagged };
	}

	const missing = platforms.ids.filter(
		(platform) =>
			overrides[platform] !== undefined && !selected.includes(platform),
	);

	return missing.length === 0
		? config
		: { ...config, platforms: [...selected, ...missing] };
}

export async function runCreate(
	values: Record<string, string | boolean | string[] | undefined>,
) {
	const overrides = buildFlagOverrides(values);

	let initialConfig: PartialConfig = {};
	if (values.preset) {
		const presetName = values.preset;
		if (typeof presetName !== "string" || !(presetName in presets))
			fail(
				`We couldn't find this preset. You can use: ${listOr.format(Object.keys(presets))}.`,
			);

		initialConfig = { ...presets[presetName] };
	}

	if (typeof values.config === "string") {
		let parsed: unknown;
		try {
			parsed = JSON.parse(readFileSync(values.config, "utf-8"));
		} catch {
			fail(`We couldn't read or parse the config file at "${values.config}".`);
		}

		const configSchema = Schema.Record(Schema.String, Schema.Unknown);

		const configResult = Schema.decodeUnknownResult(configSchema)(parsed);
		if (Result.isFailure(configResult)) {
			const issues = formatSchemaError(configResult.failure, parsed);
			const message = issues
				.map((i) =>
					i.path.length > 0
						? `  ${i.path.join(".")}: ${i.message}`
						: `  ${i.message}`,
				)
				.join("\n");

			fail(`Your config file is invalid.\n${message}`);
		}

		const acceptedKeys = acceptedConfigKeys(steps);
		const unknownKeys = Object.keys(configResult.success).filter(
			(key) => !acceptedKeys.includes(key),
		);

		const keyIssues: string[] = [];
		for (const key of unknownKeys) {
			const announced = announcedKeyIssue(key);
			if (announced !== undefined) {
				keyIssues.push(announced);
				continue;
			}

			const alias = Object.entries(options).flatMap(([flag, option]) =>
				flag === key && "configKey" in option && option.configKey !== key
					? [option.configKey]
					: [],
			)[0];

			const suggestion =
				alias ??
				acceptedKeys.reduce((closest, candidate) =>
					editDistance(key.toLowerCase(), candidate.toLowerCase()) <
					editDistance(key.toLowerCase(), closest.toLowerCase())
						? candidate
						: closest,
				);

			keyIssues.push(
				`Your config file sets ${JSON.stringify(key)}, which isn't a setting. Did you mean ${JSON.stringify(suggestion)}?`,
			);
		}

		for (const issue of keyIssues) log.error(issue);
		if (keyIssues.length !== 0) exitWithError(keyIssues.join(" "));

		const config = { ...configResult.success };
		for (const option of Object.values(options)) {
			if (!("choices" in option)) continue;

			const key = option.configKey;
			if (config[key] !== undefined && overrides[key] === undefined)
				config[key] = decodeChoice(option.choices, config[key], {
					configKey: key,
				});
		}

		const configuredWebApps = Schema.decodeUnknownResult(
			Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
		)(config.webApps);

		if (Result.isSuccess(configuredWebApps) && overrides.webApps === undefined)
			config.webApps = configuredWebApps.success.map((app, index) =>
				app.framework === undefined
					? app
					: {
							...app,
							framework: decodeChoice(options.web.choices, app.framework, {
								configKey: `webApps[${index}].framework`,
							}),
						},
			);

		initialConfig = { ...initialConfig, ...config };
	}

	const interactive = values.config === undefined || values.yes === true;
	initialConfig = withFlagPlatforms(
		{ ...initialConfig, ...overrides },
		overrides,
		interactive && !asks(),
	);

	if (typeof initialConfig.webName === "string") {
		const issue =
			webAppNameRuleIssue(initialConfig.webName) ??
			webAppNameIssue(initialConfig.webName, firstPartyAddonIds());

		if (issue !== undefined) fail(issue);
	}

	const droppedIssue =
		droppedValueIssue(initialConfig) ?? uiLibraryIssue(initialConfig);

	if (droppedIssue !== undefined) fail(droppedIssue);

	const configuredApps = Schema.decodeUnknownResult(webAppsSchema)(
		initialConfig.webApps ?? [],
	);

	if (Result.isFailure(configuredApps))
		fail(webAppsIssueMessage(configuredApps.failure));

	if (Result.isSuccess(configuredApps)) {
		const addonIds = firstPartyAddonIds();
		const issue =
			webAppNamesIssue({ ...initialConfig, webApps: configuredApps.success }) ??
			configuredApps.success
				.map((app) => webAppNameIssue(app.name, addonIds))
				.find((entry) => entry !== undefined);

		if (issue !== undefined) fail(issue);
	}

	if (values["no-install"] === true) initialConfig.installDeps = false;
	if (values["no-git"] === true) initialConfig.gitInit = false;

	await orchestrate(steps, { initialConfig, interactive });
}
