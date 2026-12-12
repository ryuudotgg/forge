import type { DatabaseProvider } from "@ryuugg/generators";
import { databaseProviders, postgresProviderIdsFor } from "@ryuugg/generators";
import { select } from "../../prompt";
import { defineStep, SKIP } from "../types";

type ProviderOption = DatabaseProvider | "none";

const databaseProviderStep = defineStep<DatabaseProvider>({
	id: "databaseProvider",
	group: "data",
	configKey: "databaseProvider",

	dependencies: ["database", "orm"],

	shouldRun: (config) => !!config.database,

	async execute(config) {
		let options: ProviderOption[];
		let message: string;
		switch (config.database) {
			case "mysql": {
				options = ["planetscale", "none"];
				message = "Do you want a managed MySQL database?";
				break;
			}

			case "postgresql": {
				options = [...postgresProviderIdsFor(config.orm), "none"];
				message = "Do you want a managed PostgreSQL database?";
				break;
			}

			case "sqlite": {
				options = ["turso", "none"];
				message = "Do you want a managed SQLite database?";
				break;
			}

			default:
				return SKIP;
		}

		const provider = await select({
			message,
			options: options.map((option) => ({
				label: option === "none" ? "None" : databaseProviders.label(option),
				value: option,
			})),
		});

		if (provider === "none") return SKIP;

		return provider;
	},
});

export default databaseProviderStep;
