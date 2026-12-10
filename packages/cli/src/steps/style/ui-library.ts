import { isCancel, select } from "@clack/prompts";
import { hasUiPackage, uiLibraries } from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { cancel } from "../../utils/cancel";
import { listAnd } from "../../utils/list";
import { webAppLabels } from "../../utils/web-apps";
import { defineStep, SKIP } from "../types";

export const uiLibrarySchema = Schema.Literals(uiLibraries.ids);

const uiLibraryStep = defineStep<typeof uiLibrarySchema.Type>({
	id: "uiLibrary",
	group: "style",
	schema: uiLibrarySchema,
	configKey: "uiLibrary",

	dependencies: ["web", "webApps", "styleFramework"],

	shouldRun: hasUiPackage,

	async execute(config, interactive) {
		if (!interactive) {
			const normalized = uiLibraries.normalize(config.uiLibrary);
			if (normalized) {
				const result = Schema.decodeResult(uiLibrarySchema)(normalized);
				if (Result.isSuccess(result)) return result.success;
			}

			return SKIP;
		}

		const uiLibrary = await select({
			message: config.webApps?.length
				? `Which primitive library should your UI components use for ${listAnd.format(webAppLabels(config))}?`
				: "Which primitive library should your UI components use?",
			options: uiLibraries.ids.map((option) => ({
				label: uiLibraries.label(option),
				value: option,
			})),
		});

		if (isCancel(uiLibrary)) cancel();

		return uiLibrary;
	},
});

export default uiLibraryStep;
