import { catalogs as catalogChoices } from "@ryuugg/generators";
import { select } from "../../prompt";
import { defineStep } from "../types";

export default defineStep({
	id: "catalogs",
	group: "project",
	configKey: "catalogs",

	dependencies: ["packageManager"],

	shouldRun: (config) => config.packageManager === "pnpm",

	async execute() {
		const catalogs = await select({
			message:
				"How do you want to manage dependency versions with pnpm Catalogs?",

			options: [
				{
					label: catalogChoices.label("flat"),
					value: "flat" as const,
					hint: "single shared catalog for all deps",
				},
				{
					label: catalogChoices.label("scoped"),
					value: "scoped" as const,
					hint: "one catalog per group (catalog:framework, catalog:tooling, ...)",
				},
				{
					label: catalogChoices.label("none"),
					value: "none" as const,
					hint: "no catalogs, inline version strings",
				},
			],
		});

		return catalogs;
	},
});
