import { isCancel, select } from "@clack/prompts";
import { catalogs as catalogChoices } from "@ryuugg/generators";
import { Schema } from "effect";
import { cancel } from "../../utils/cancel";
import { defineStep, SKIP, type Skip } from "../types";

export const catalogsSchema = Schema.Literals(catalogChoices.ids);

type Catalogs = typeof catalogsSchema.Type;

export default defineStep<Catalogs>({
	id: "catalogs",
	group: "project",
	schema: catalogsSchema,

	dependencies: ["packageManager"],

	shouldRun: (config) => config.packageManager === "pnpm",

	async execute(_config, interactive): Promise<Catalogs | Skip> {
		if (!interactive) return SKIP;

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

		if (isCancel(catalogs)) cancel();

		return catalogs;
	},
});
