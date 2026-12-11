import { databases } from "@ryuugg/generators";
import { select } from "../../prompt";
import { defineStep, SKIP } from "../types";

const databaseStep = defineStep({
	id: "database",
	group: "data",
	configKey: "database",

	shouldRun: (config) => !!config.backend && config.backend !== "convex",

	async execute() {
		const database = await select({
			message: "What is your preferred database?",
			options: [
				...databases.ids.map((option) => ({
					label: databases.label(option),
					value: option,
				})),
				{ label: "None", value: "none" as const },
			],
		});

		if (database === "none") return SKIP;

		return database;
	},
});

export default databaseStep;
