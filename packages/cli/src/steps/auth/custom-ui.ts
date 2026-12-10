import { confirm, isCancel } from "@clack/prompts";
import {
	type AuthenticationProvider,
	authenticationProviders,
} from "@ryuugg/generators";
import { Schema } from "effect";
import { cancel } from "../../utils/cancel";
import { listAnd } from "../../utils/list";
import { defineStep, SKIP } from "../types";

export const authenticationCustomUISchema = Schema.Boolean;

const customUIProviders = [
	"workos",
	"clerk",
] as const satisfies ReadonlyArray<AuthenticationProvider>;

const offered = customUIProviders.some((id) =>
	authenticationProviders.available(id),
);

const authenticationCustomUIStep = defineStep<boolean>({
	id: "authenticationCustomUI",
	group: "auth",
	schema: authenticationCustomUISchema,
	configKey: "authenticationCustomUI",

	announced: offered
		? undefined
		: `It only applies to ${listAnd.format(customUIProviders.map((id) => authenticationProviders.label(id)))}, and we don't support them yet.`,

	dependencies: ["authentication"],

	shouldRun: (config) =>
		customUIProviders.some((id) => id === config.authentication),

	async execute(config, interactive) {
		if (!interactive) {
			if (config.authenticationCustomUI !== undefined)
				return config.authenticationCustomUI;

			return SKIP;
		}

		const authenticationCustomUI = await confirm({
			message: `Do you want a custom UI for ${config.authentication ? authenticationProviders.label(config.authentication) : "this provider"}?`,
			active: "Yes",
			inactive: "No",
		});

		if (isCancel(authenticationCustomUI)) cancel();

		return authenticationCustomUI;
	},
});

export default authenticationCustomUIStep;
