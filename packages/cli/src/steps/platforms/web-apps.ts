import {
	loadDefinitionRegistry,
	primaryWebAppName,
	type WebAppConfig,
	webAppNamesIssue,
	webAppsIssueMessage,
	webAppsSchema,
} from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { confirm, text } from "../../prompt";
import { defineStep, SKIP } from "../types";
import { selectWebFramework } from "./web";

export function webAppNameIssue(name: string, addonIds: ReadonlyArray<string>) {
	if (addonIds.includes(name))
		return `${name} is an addon id. Pick another name for this web app.`;
}

export function firstPartyAddonIds() {
	return loadDefinitionRegistry().registry.addons.map((addon) => addon.id);
}

export default defineStep<ReadonlyArray<WebAppConfig>>({
	id: "webApps",
	group: "platforms",
	configKey: "webApps",
	dependencies: ["web", "webName"],
	shouldRun: (config) => !!config.platforms?.includes("web"),
	async execute(config) {
		const apps: WebAppConfig[] = [];
		const addonIds = firstPartyAddonIds();

		for (;;) {
			const more = await confirm({
				message: "Do you want to add another web app?",
				initialValue: false,
			});

			if (!more) return apps.length === 0 ? SKIP : apps;

			const name = await text({
				message: "What is the name of this web app?",
				validate(value) {
					const result = Schema.decodeUnknownResult(webAppsSchema)([
						...apps,
						{ name: value ?? "", framework: "nextjs" },
					]);

					if (Result.isFailure(result))
						return webAppsIssueMessage(result.failure);

					return (
						webAppNameIssue(value ?? "", addonIds) ??
						webAppNamesIssue({
							web: config.web,
							webName: primaryWebAppName(config),
							webApps: result.success,
						})
					);
				},
			});

			const framework = await selectWebFramework(
				`Which web framework should ${name} use?`,
				false,
			);

			const client = await confirm({
				message: `Mark ${name} as an API client?`,
				initialValue: false,
			});

			const result = Schema.decodeUnknownResult(webAppsSchema)([
				...apps,
				{ name, framework, ...(client ? { client: true } : {}) },
			]);

			if (Result.isFailure(result)) throw result.failure;

			apps.push(...result.success.slice(apps.length));
		}
	},
});
