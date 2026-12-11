import { log } from "@clack/prompts";
import type { WebFramework } from "@ryuugg/generators";
import { webFrameworks } from "@ryuugg/generators";
import { select } from "../../prompt";
import { choiceOptions, unsupportedMessage } from "../../utils/choices";
import { defineStep } from "../types";

export async function selectWebFramework(
	message: string,
	recommend: boolean,
): Promise<WebFramework> {
	for (;;) {
		const web = await select({
			message,
			options: choiceOptions(webFrameworks).map((option, index) =>
				recommend && index === 0
					? { ...option, label: `${option.label} (Recommended)` }
					: option,
			),
		});

		if (webFrameworks.available(web)) return web;

		log.warn(unsupportedMessage(webFrameworks, [web]));
	}
}

const webStep = defineStep({
	id: "web",
	group: "platforms",
	configKey: "web",

	dependencies: ["platforms"],

	shouldRun: (config) => !!config.platforms?.includes("web"),

	async execute() {
		return selectWebFramework("What is your preferred web framework?", true);
	},
});

export default webStep;
