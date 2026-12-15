import { log } from "@clack/prompts";
import {
	type AuthPlugin,
	authPluginRequirementMessage,
	authPlugins,
	backendSupport,
	createFields,
	twoFactorSkippedMessage,
	twoFactorSkippingMethods,
	unmetAuthPluginRequirements,
} from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { multiselect } from "../../prompt";
import { choiceOptions } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

const authPluginsStep = defineStep({
	id: "authPlugins",
	group: "auth",
	configKey: "authPlugins",
	dependencies: ["authentication", "authMethods"],
	shouldRun: (config) => config.authentication === "better-auth",

	async execute(config) {
		const allowed = backendSupport(config)?.authPlugins;
		if (allowed?.length === 0) return SKIP;

		let initialValues: AuthPlugin[] = [];
		for (;;) {
			const selection = await multiselect({
				message: "Which Better Auth plugins do you want?",
				required: false,
				options: choiceOptions(authPlugins).filter(
					({ value }) => !allowed || allowed.includes(value),
				),
				initialValues,
			});

			if (selection.length === 0) return SKIP;

			const decoded = Schema.decodeUnknownResult(
				createFields.authPlugins.schema,
			)(selection);

			if (Result.isFailure(decoded)) {
				log.warn("Choose only the plugins we support today.");
				initialValues = selection.filter((plugin) =>
					authPlugins.available(plugin),
				);

				continue;
			}

			const missing = unmetAuthPluginRequirements({
				...config,
				authPlugins: selection,
			});

			if (missing.length !== 0) {
				log.warn(authPluginRequirementMessage(missing));
				initialValues = selection.filter((plugin) => !missing.includes(plugin));
				continue;
			}

			const skipping = twoFactorSkippingMethods({
				...config,
				authPlugins: selection,
			});

			if (skipping.length === 0) return selection;

			log.warn(twoFactorSkippedMessage(skipping));
			initialValues = selection.filter((plugin) => plugin !== "two-factor");
		}
	},
});

export default authPluginsStep;
