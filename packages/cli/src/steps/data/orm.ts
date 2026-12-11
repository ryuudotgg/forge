import { orms } from "@ryuugg/generators";
import { select } from "../../prompt";
import { defineStep, SKIP } from "../types";

const ormStep = defineStep({
	id: "orm",
	group: "data",
	configKey: "orm",

	dependencies: ["database"],

	shouldRun: (config) => !!config.database,

	async execute() {
		const orm = await select({
			message: "What is your preferred ORM?",
			options: [
				...orms.ids.map((option) => ({
					label: orms.label(option),
					value: option,
				})),
				{ label: "None", value: "none" as const },
			],
		});

		if (orm === "none") return SKIP;

		return orm;
	},
});

export default ormStep;
