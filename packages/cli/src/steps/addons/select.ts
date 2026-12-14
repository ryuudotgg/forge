import {
	getCatalogEntry,
	type OptionalAddon,
	optionalAddonIssue,
	optionalAddons,
	recommendedAddons,
} from "@ryuugg/generators";
import { multiselect } from "../../prompt";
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
		const options = optionalAddons.ids
			.filter((id) => optionalAddonIssue(id, config) === undefined)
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
