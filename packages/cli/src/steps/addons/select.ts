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
		const selectedAddons = await multiselect({
			message: "Which addons do you want to include?",
			required: false,
			initialValues: recommendedAddons.filter((addon) => visible.has(addon)),

			options,
		});

		return selectedAddons.length === 0 ? SKIP : selectedAddons;
	},
});

export default addonsStep;
