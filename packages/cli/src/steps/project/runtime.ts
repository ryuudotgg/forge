import { log } from "@clack/prompts";
import { projectRuntimes } from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep } from "../types";

const runtimeStep = defineStep({
	id: "runtime",
	group: "project",
	configKey: "runtime",

	shouldRun: () => true,

	async execute() {
		for (;;) {
			const runtime = await select({
				message: "What JavaScript runtime do you want to use?",
				options: choiceOptions(projectRuntimes).map((option, index) =>
					index === 0
						? { ...option, label: `${option.label} (Recommended)` }
						: option,
				),
			});

			if (projectRuntimes.available(runtime)) return runtime;

			log.warn(unsupportedMessage(projectRuntimes, [runtime]));
		}
	},
});

export default runtimeStep;
