import { builtins, emailProviders, resolveApiHost } from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions } from "../../utils/choices";
import { defineStep, SKIP } from "../types";

const emailProviderStep = defineStep({
	id: "emailProvider",
	group: "backend",
	configKey: "emailProvider",
	shouldRun: (config) =>
		config.emailProvider !== undefined ||
		(!config.addons?.includes("docker-api") &&
			!config.addons?.includes("cloudflare-api") &&
			resolveApiHost(config, "api", builtins.frameworks) !== undefined) ||
		config.addons?.includes("worker") === true,
	async execute(config) {
		const provider = await select({
			message: "Which email provider would you like to use?",
			options: [
				...choiceOptions(emailProviders),
				...(config.authentication === "better-auth" &&
				config.authMethods?.some(
					(method) => method === "email-otp" || method === "magic-link",
				)
					? []
					: [{ label: "None", value: "none" }]),
			],
		});

		if (provider === "none") return SKIP;

		return emailProviders.normalize(provider) ?? SKIP;
	},
});

export default emailProviderStep;
