import { log } from "@clack/prompts";
import { CommandProbe } from "@ryuugg/core";
import {
	getCatalogEntry,
	type OptionalAddon,
	optionalAddonIssue,
	optionalAddons,
	recommendedAddons,
} from "@ryuugg/generators";
import { Effect } from "effect";
import { multiselect } from "../../prompt";
import { runCliEffectValue } from "../../runtime";
import { defineStep, SKIP } from "../types";

function addonOption(addon: OptionalAddon) {
	const entry = getCatalogEntry(addon);
	if (entry === undefined || entry.hidden) return [];

	return [
		{
			hint: entry.summary,
			label: entry.name,
			value: addon,
		},
	];
}

const addonsStep = defineStep({
	id: "addons",
	group: "addons",
	configKey: "addons",

	shouldRun: () => true,

	async execute(config) {
		const node =
			optionalAddonIssue("docker-api", config) === undefined
				? await runCliEffectValue(
						CommandProbe.readVersion("node").pipe(
							Effect.orElseSucceed(() => ""),
						),
					)
				: undefined;

		const options = optionalAddons.ids
			.filter((id) => optionalAddonIssue(id, config, node) === undefined)
			.flatMap(addonOption);

		if (options.length === 0) return SKIP;

		const visible = new Set(options.map((option) => option.value));

		let initialValues = recommendedAddons.filter((addon) => visible.has(addon));
		for (;;) {
			const selection = await multiselect({
				message: "Which addons do you want to include?",
				required: false,
				initialValues,
				options,
			});

			if (selection.length === 0) return SKIP;

			const next = { ...config, addons: selection };
			const issue = selection
				.map((id) => optionalAddonIssue(id, next, node))
				.find((message) => message !== undefined);

			if (issue === undefined) return selection;

			log.warn(issue);
			initialValues = selection;
		}
	},
});

export default addonsStep;
