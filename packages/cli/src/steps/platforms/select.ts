import { log } from "@clack/prompts";
import {
	type Platform,
	platforms as platformChoices,
} from "@ryuugg/generators";
import { multiselect } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep, type PartialConfig } from "../types";

function initialPlatforms(config: PartialConfig): Platform[] {
	const implied = platformChoices.ids.filter(
		(platform) => config[platform] !== undefined,
	);

	return implied.length === 0 ? ["web"] : implied;
}

const platformsStep = defineStep<Platform[]>({
	id: "platforms",
	group: "platforms",
	configKey: "platforms",
	flags: platformChoices.ids
		.filter((platform) => platformChoices.available(platform))
		.map((platform) => `--${platform}`),

	shouldRun: () => true,

	async execute(config) {
		for (;;) {
			const selectedPlatforms = await multiselect({
				message: "What platforms do you want to support?",
				required: true,
				initialValues: initialPlatforms(config),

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

			return selectedPlatforms;
		}
	},
});

export default platformsStep;
