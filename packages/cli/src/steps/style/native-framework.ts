import { log } from "@clack/prompts";
import { mobileFrameworks, nativeStyleFrameworks } from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

const nativeStyleFrameworkStep = defineStep({
	id: "nativeStyleFramework",
	group: "style",
	configKey: "nativeStyleFramework",

	shouldRun: (config) => !!config.mobile,

	async execute(config) {
		for (;;) {
			const nativeStyleFramework = await select({
				message: `Which styling framework do you want to use for ${config.mobile ? mobileFrameworks.label(config.mobile) : "mobile"}?`,
				options: [
					...choiceOptions(nativeStyleFrameworks),
					{ label: "None", value: "none" as const },
				],
			});

			if (nativeStyleFramework === "none") return SKIP;
			if (nativeStyleFrameworks.available(nativeStyleFramework))
				return nativeStyleFramework;

			log.warn(
				unsupportedMessage(nativeStyleFrameworks, [nativeStyleFramework]),
			);
		}
	},
});

export default nativeStyleFrameworkStep;
