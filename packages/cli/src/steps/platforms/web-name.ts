import { webAppNameRuleIssue, webAppNamesIssue } from "@ryuugg/generators";
import { text } from "../../prompt";
import { defineStep } from "../types";
import { firstPartyAddonIds, webAppNameIssue } from "./web-apps";

export default defineStep({
	id: "webName",
	group: "platforms",
	configKey: "webName",
	dependencies: ["web"],
	shouldRun: (config) => config.web !== undefined,
	async execute(config) {
		const addonIds = firstPartyAddonIds();
		const name = await text({
			message: "What is the name of your web app?",
			initialValue: "web",
			validate(value) {
				return (
					webAppNameRuleIssue(value ?? "") ??
					webAppNameIssue(value ?? "", addonIds) ??
					webAppNamesIssue({ ...config, webName: value ?? "" })
				);
			},
		});

		return name;
	},
});
