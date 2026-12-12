import { log } from "@clack/prompts";
import { desktopFrameworks, styleFrameworks } from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { listAnd } from "../../utils/list";
import { stripNulls } from "../../utils/strip-nulls";
import { webAppLabels } from "../../utils/web-apps";
import { defineStep, SKIP } from "../types";

const styleFrameworkStep = defineStep({
	id: "styleFramework",
	group: "style",
	configKey: "style",
	dependencies: ["webApps"],

	shouldRun: (config) => !!(config.web || config.desktop),

	async execute(config) {
		for (;;) {
			const styleFramework = await select({
				message: `Which styling framework do you want to use for ${listAnd.format(
					stripNulls([
						...webAppLabels(config),
						config.desktop ? desktopFrameworks.label(config.desktop) : null,
					]),
				)}?`,
				options: [
					...choiceOptions(styleFrameworks),
					{ label: "None", value: "none" as const },
				],
			});

			if (styleFramework === "none") return SKIP;
			if (styleFrameworks.available(styleFramework)) return styleFramework;

			log.warn(unsupportedMessage(styleFrameworks, [styleFramework]));
		}
	},
});

export default styleFrameworkStep;
