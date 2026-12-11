import { log } from "@clack/prompts";
import {
	type Platform,
	platforms as platformChoices,
} from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { multiselect } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

export const platformsSchema = Schema.NonEmptyArray(
	Schema.Literals(platformChoices.ids),
).pipe(
	Schema.check(
		Schema.makeFilter((values) => {
			const unavailable = values.filter(
				(value) => !platformChoices.available(value),
			);

			return unavailable.length === 0
				? undefined
				: unsupportedMessage(platformChoices, unavailable);
		}),
	),
);

const platformsStep = defineStep<typeof platformsSchema.Type>({
	id: "platforms",
	group: "platforms",
	schema: platformsSchema,
	configKey: "platforms",
	flags: platformChoices.ids
		.filter((platform) => platformChoices.available(platform))
		.map((platform) => `--${platform}`),

	shouldRun: () => true,

	async execute(config, interactive) {
		if (!interactive) {
			if (Array.isArray(config.platforms)) {
				const normalized = config.platforms
					.map((platform) => platformChoices.normalize(platform))
					.filter((platform): platform is Platform => platform !== undefined);

				const result = Schema.decodeUnknownResult(platformsSchema)(normalized);
				if (Result.isSuccess(result)) return result.success;
			}

			return SKIP;
		}

		for (;;) {
			const selectedPlatforms = await multiselect({
				message: "What platforms do you want to support?",
				required: true,
				initialValues: platformChoices.ids.filter(
					(platform) => config[platform] !== undefined,
				),

				options: choiceOptions(platformChoices),
			});

			const unavailable = selectedPlatforms.filter(
				(platform) => !platformChoices.available(platform),
			);

			if (unavailable.length > 0) {
				log.warn(unsupportedMessage(platformChoices, unavailable));
				continue;
			}

			const dropped = platformChoices.ids.find(
				(platform) =>
					config[platform] !== undefined &&
					!selectedPlatforms.includes(platform),
			);

			if (dropped !== undefined) {
				log.warn(
					`A ${dropped} framework needs the ${platformChoices.label(dropped)} platform.`,
				);

				continue;
			}

			const result =
				Schema.decodeUnknownResult(platformsSchema)(selectedPlatforms);

			if (Result.isFailure(result)) return SKIP;

			return result.success;
		}
	},
});

export default platformsStep;
