import { checkPackageManager, packageManagers } from "@ryuugg/core";
import { Result, Schema } from "effect";
import { fail } from "../../outcome";
import { select } from "../../prompt";
import { runCliEffectValue } from "../../runtime";
import { defineStep, type PartialConfig } from "../types";

const packageManagerOptions = Object.values(packageManagers).map(
	(p) => p.displayName,
);

export const packageManagerSchema = Schema.Literals(packageManagerOptions);

function getSmartDefault(
	runtime: PartialConfig["runtime"],
): typeof packageManagerSchema.Type {
	switch (runtime) {
		case "Bun":
			return "Bun";

		case "Deno":
			return "pnpm";

		default:
			return "pnpm";
	}
}

async function requirePackageManager(
	packageManager: typeof packageManagerSchema.Type,
) {
	const check = await runCliEffectValue(checkPackageManager(packageManager));
	if (!check.ok) fail(check.message);
}

const packageManagerStep = defineStep<typeof packageManagerSchema.Type>({
	id: "packageManager",
	group: "project",
	schema: packageManagerSchema,
	configKey: "packageManager",

	dependencies: ["runtime"],

	shouldRun: () => true,

	async validate(value) {
		const result = Schema.decodeUnknownResult(packageManagerSchema)(value);
		if (Result.isFailure(result)) return;
		await requirePackageManager(result.success);
	},

	async execute(config, interactive) {
		const smartDefault = getSmartDefault(config.runtime);
		if (!interactive) {
			await requirePackageManager(smartDefault);
			return smartDefault;
		}

		const packageManager = await select({
			message: "What package manager do you want to use?",
			options: packageManagerOptions.map((option) => ({
				label: option === smartDefault ? `${option} (Recommended)` : option,
				value: option,
			})),
		});

		await requirePackageManager(packageManager);
		return packageManager;
	},
});

export default packageManagerStep;
