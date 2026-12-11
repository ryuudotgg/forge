import { log } from "@clack/prompts";
import { projectRuntimes } from "@ryuugg/generators";
import { Schema } from "effect";
import { select } from "../../prompt";
import {
	availableChoice,
	choiceOptions,
	unsupportedMessage,
} from "../../utils/choices";
import { defineStep } from "../types";

export const runtimeSchema = Schema.Literals(projectRuntimes.ids).pipe(
	Schema.check(Schema.makeFilter(availableChoice(projectRuntimes))),
);

const runtimeStep = defineStep<typeof runtimeSchema.Type>({
	id: "runtime",
	group: "project",
	schema: runtimeSchema,
	configKey: "runtime",

	shouldRun: () => true,

	async execute(config, interactive) {
		if (!interactive) {
			const normalized = projectRuntimes.normalize(config.runtime);
			if (normalized && projectRuntimes.available(normalized))
				return normalized;

			return "Node.js";
		}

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
