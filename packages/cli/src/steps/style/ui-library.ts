import { hasUiPackage, uiLibraries } from "@ryuugg/generators";
import { select } from "../../prompt";
import { listAnd } from "../../utils/list";
import { webAppLabels } from "../../utils/web-apps";
import { defineStep } from "../types";

const uiLibraryStep = defineStep({
	id: "uiLibrary",
	group: "style",
	configKey: "uiLibrary",

	dependencies: ["web", "webApps", "styleFramework"],

	shouldRun: hasUiPackage,

	async execute(config) {
		const uiLibrary = await select({
			message: config.webApps?.length
				? `Which primitive library should your UI components use for ${listAnd.format(webAppLabels(config))}?`
				: "Which primitive library should your UI components use?",
			options: uiLibraries.ids.map((option) => ({
				label: uiLibraries.label(option),
				value: option,
			})),
		});

		return uiLibrary;
	},
});

export default uiLibraryStep;
