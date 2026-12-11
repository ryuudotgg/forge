import { log } from "@clack/prompts";
import { mobileFrameworks } from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep } from "../types";

const mobileStep = defineStep({
	id: "mobile",
	group: "platforms",
	configKey: "mobile",

	dependencies: ["platforms"],

	shouldRun: (config) => !!config.platforms?.includes("mobile"),

	async execute() {
		for (;;) {
			const mobile = await select({
				message: "What is your preferred mobile framework?",
				options: choiceOptions(mobileFrameworks).map((option, index) =>
					index === 0
						? { ...option, label: `${option.label} (Recommended)` }
						: option,
				),
			});

			if (mobileFrameworks.available(mobile)) return mobile;

			log.warn(unsupportedMessage(mobileFrameworks, [mobile]));
		}
	},
});

export default mobileStep;
