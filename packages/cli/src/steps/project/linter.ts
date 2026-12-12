import { log } from "@clack/prompts";
import { linters } from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

const linterStep = defineStep({
	id: "linter",
	group: "project",
	configKey: "linter",

	shouldRun: () => true,

	async execute() {
		for (;;) {
			const linter = await select({
				message: "What is your preferred linter/formatter?",
				options: [
					...choiceOptions(linters),
					{ label: "None", value: "none" as const },
				],
			});

			if (linter === "none") return SKIP;
			if (linters.available(linter)) return linter;

			log.warn(unsupportedMessage(linters, [linter]));
		}
	},
});

export default linterStep;
