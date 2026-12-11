import { log } from "@clack/prompts";
import {
	apiHostError,
	authenticationProviders,
	builtins,
	resolveApiHost,
} from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

const authenticationStep = defineStep({
	id: "authentication",
	group: "auth",
	configKey: "authentication",

	dependencies: ["orm"],
	shouldRun: (config) =>
		!!config.orm &&
		config.backend !== "convex" &&
		(config.authentication !== undefined ||
			resolveApiHost(config, "auth", builtins.frameworks) !== undefined),

	validate: (_value, config) => {
		const failure = apiHostError(
			config,
			{ id: "better-auth", name: "Better Auth", slot: "auth" },
			builtins.frameworks,
		);

		if (failure !== undefined) throw failure;
	},

	async execute() {
		for (;;) {
			const authentication = await select({
				message: "What is your preferred way to handle authentication?",
				options: [
					...choiceOptions(authenticationProviders),
					{ label: "None", value: "none" as const },
				],
			});

			if (authentication === "none") return SKIP;

			if (authenticationProviders.available(authentication))
				return authentication;

			log.warn(unsupportedMessage(authenticationProviders, [authentication]));
		}
	},
});

export default authenticationStep;
