import { log } from "@clack/prompts";
import {
	backendIssue,
	backends,
	builtins,
	resolveApiHost,
} from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

export default defineStep<string>({
	id: "backend",
	group: "backend",
	configKey: "backend",

	shouldRun: () => true,
	validate: (value, config) => {
		const normalized = backends.normalize(value);
		if (normalized !== undefined) config.backend = normalized;
	},

	async execute(config) {
		const recommended =
			resolveApiHost(
				{ ...config, backend: "self" },
				"api",
				builtins.frameworks,
			) === "web"
				? "self"
				: (backends.availableIds.find((id) => id !== "self") ?? "self");

		for (;;) {
			const backend = await select({
				message: "What is your preferred backend framework?",
				initialValue: recommended,
				options: [
					...choiceOptions(backends)
						.filter(
							({ value }) =>
								backendIssue({ ...config, backend: value }) === undefined,
						)
						.map((option) =>
							recommended === option.value
								? { ...option, label: `${option.label} (Recommended)` }
								: option,
						),
					{ label: "None", value: "none" as const },
				],
			});

			if (backend === "none") return SKIP;
			if (backends.available(backend)) return backend;

			log.warn(unsupportedMessage(backends, [backend]));
		}
	},
});
