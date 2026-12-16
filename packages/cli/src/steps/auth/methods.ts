import { log } from "@clack/prompts";
import {
	authMethods,
	authPasskeyIssue,
	backendSupport,
	createFields,
	resolveAuthMethods,
} from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { multiselect } from "../../prompt";
import { choiceOptions } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

function sameMethods(
	left: ReadonlyArray<string>,
	right: ReadonlyArray<string>,
): boolean {
	return (
		left.length === right.length &&
		left.every((method) => right.includes(method))
	);
}

const authMethodsStep = defineStep({
	id: "authMethods",
	group: "auth",
	configKey: "authMethods",
	dependencies: ["authentication"],
	shouldRun: (config) => config.authentication === "better-auth",

	async execute(config) {
		const allowed = backendSupport(config)?.authMethods;
		if (allowed?.length === 1) return SKIP;

		const availableMethods = choiceOptions(authMethods).filter(
			({ value }) =>
				(!allowed || allowed.includes(value)) &&
				(config.web !== undefined || value !== "passkey"),
		);

		const initialValues = resolveAuthMethods(config).filter((method) =>
			availableMethods.some(({ value }) => value === method),
		);

		for (;;) {
			const selection = await multiselect({
				message: "How should people sign in?",
				required: true,
				options: availableMethods,
				initialValues,
			});

			const result = Schema.decodeUnknownResult(
				createFields.authMethods.schema,
			)(selection);

			if (Result.isSuccess(result)) {
				const issue = authPasskeyIssue({
					...config,
					authMethods: result.success,
				});

				// A stored default would stop following resolveAuthMethods when platforms change later.
				if (issue === undefined)
					return sameMethods(result.success, resolveAuthMethods(config))
						? SKIP
						: result.success;

				log.warn(issue);
				continue;
			}

			log.warn("Choose at least one supported sign-in method.");
		}
	},
});

export default authMethodsStep;
