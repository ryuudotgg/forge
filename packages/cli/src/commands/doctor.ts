import {
	doctorEnvironment,
	doctorPackages,
	doctorState,
	type Finding,
	finding,
} from "@ryuugg/core";
import {
	forgeConfigSchema,
	missingLocalKeys,
	resolveForgeConfig,
} from "@ryuugg/generators";
import { Effect, Schema } from "effect";
import {
	configIssue,
	malformedConfigIssue,
	ormIssue,
	uiLibraryIssue,
	webAppConfigShapeIssue,
} from "../config/schema";
import { normalizedSettings } from "../config/settings";
import { endCommand, runCliEffectValue } from "../runtime";

const diagnose = Effect.fn("Doctor.diagnose")(function* (file?: string) {
	const env = yield* doctorEnvironment(".", file);
	const { config: stored, modules, paths, findings } = yield* doctorState(".");
	if (!stored) return findings;

	const config = normalizedSettings(stored);
	if (
		!Object.keys(config).length ||
		webAppConfigShapeIssue(stored) ||
		!Schema.is(forgeConfigSchema)(config) ||
		malformedConfigIssue(config) ||
		configIssue(config) ||
		ormIssue(config) ||
		uiLibraryIssue(config)
	) {
		findings.push(
			finding(
				"invalid-config",
				".forge/manifest.json",
				"The saved Forge settings are invalid.",
				"Restore a valid configuration for the installed modules.",
			),
		);

		return findings;
	}

	const { pm } = resolveForgeConfig(config);
	findings.push(...(yield* doctorPackages(".", paths, pm)));

	for (const module of modules)
		for (const key of missingLocalKeys(config, module.definitionIds, env))
			findings.push(
				finding(
					"missing-env",
					module.root,
					env[key] ? `${key} is invalid.` : `${key} is missing or empty.`,
					file === undefined
						? `Set ${key} in the process environment or pass --env-file with a local file.`
						: process.env[key] !== undefined
							? `Correct ${key} in the process environment. It overrides the file.`
							: `Set a valid ${key} in the selected env file.`,
				),
			);

	return findings;
});

function describe(findings: readonly Finding[]) {
	if (!findings.length) return "Forge found no local setup problems.";

	return findings
		.map(
			({ severity, code, path, message, action }) =>
				`${severity} [${code}] ${path}\n  ${message} ${action}`,
		)
		.join("\n");
}

export async function runDoctor(file: string | undefined, json: boolean) {
	const findings = await runCliEffectValue(diagnose(file));
	console.log(
		json
			? JSON.stringify({ forgeDoctorVersion: 1, findings }, null, "\t")
			: describe(findings),
	);

	if (findings.some((f) => f.severity === "error")) endCommand(2);
}
