import { log } from "@clack/prompts";
import {
	apiHostError,
	authenticationProviders,
	builtins,
	resolveApiHost,
	workosIssue,
} from "@ryuugg/generators";
import { select } from "../../prompt";
import { asks } from "../../run";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

const authenticationStep = defineStep({
	id: "authentication",
	group: "auth",
	configKey: "authentication",

	dependencies: ["orm"],
	shouldRun: (config) =>
		config.authentication === "workos" ||
		(asks() && workosIssue(config) === undefined) ||
		(!!config.orm &&
			config.backend !== "convex" &&
			(config.authentication !== undefined ||
				resolveApiHost(config, "auth", builtins.frameworks) !== undefined)),

	validate: (value, config) => {
		if (value === "workos") {
			const issue = workosIssue(config);
			if (issue !== undefined) throw new Error(issue);
			return;
		}

		const failure = apiHostError(
			config,
			{ id: "better-auth", name: "Better Auth", slot: "auth" },
			builtins.frameworks,
		);

		if (failure !== undefined) throw failure;
	},

	async execute(config) {
		const hosted = workosIssue(config) === undefined;
		const options = choiceOptions(authenticationProviders).filter(
			({ value }) => (hosted ? value === "workos" : value !== "workos"),
		);

		for (;;) {
			const authentication = await select({
				message: "What is your preferred way to handle authentication?",
				...(hosted ? { initialValue: "none" as const } : {}),
				options: [...options, { label: "None", value: "none" as const }],
			});

			if (authentication === "none") return SKIP;

			if (authenticationProviders.available(authentication))
				return authentication;

			log.warn(unsupportedMessage(authenticationProviders, [authentication]));
		}
	},
});

export default authenticationStep;
