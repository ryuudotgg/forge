import { checkPackageManager, type PackageManager } from "@ryuugg/core";
import { packageManagerChoices } from "@ryuugg/generators";
import { fail } from "../../outcome";
import { select } from "../../prompt";
import { runCliEffectValue } from "../../runtime";
import { defineStep, type PartialConfig } from "../types";

function getSmartDefault(runtime: PartialConfig["runtime"]): PackageManager {
	switch (runtime) {
		case "Bun":
			return "Bun";

		case "Deno":
			return "pnpm";

		default:
			return "pnpm";
	}
}

async function requirePackageManager(packageManager: PackageManager) {
	const check = await runCliEffectValue(checkPackageManager(packageManager));
	if (!check.ok) fail(check.message);
}

const packageManagerStep = defineStep({
	id: "packageManager",
	group: "project",
	configKey: "packageManager",

	dependencies: ["runtime"],

	shouldRun: () => true,

	async validate(value) {
		const packageManager = packageManagerChoices.normalize(value);
		if (packageManager !== undefined)
			await requirePackageManager(packageManager);
	},

	async execute(config) {
		const smartDefault = getSmartDefault(config.runtime);
		const packageManager = await select({
			message: "What package manager do you want to use?",
			initialValue: smartDefault,
			options: packageManagerChoices.ids.map((option) => ({
				label: option === smartDefault ? `${option} (Recommended)` : option,
				value: option,
			})),
		});

		await requirePackageManager(packageManager);
		return packageManager;
	},
});

export default packageManagerStep;
