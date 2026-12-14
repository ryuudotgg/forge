import { describe, it } from "vitest";
import {
	linterSwitchCases,
	linterSwitchConfig,
	oxcCheckCases,
	oxcCheckConfig,
} from "../smoke-configs";
import { createProject, withScenarioWorkspace } from "../utils/harness";
import { expectFreshLinterCheck, expectLinterSwitch } from "../utils/linter";

describe.runIf(process.env.FORGE_SMOKE === "1")("install smoke", () => {
	it.each(linterSwitchCases)(
		"switches $from to $to on the default preset",
		async ({ from, to, surfaces }) => {
			await withScenarioWorkspace(
				`smoke-switch-${from}-${to}`,
				async (workspace) => {
					await createProject(workspace, linterSwitchConfig(from));
					await expectLinterSwitch(workspace, { from, to, surfaces });
				},
			);
		},
		600_000,
	);

	it.each(oxcCheckCases)(
		"passes its own Oxc check on a fresh $name project",
		async ({ name, config }) => {
			await withScenarioWorkspace(`smoke-oxc-${name}`, async (workspace) => {
				await createProject(workspace, oxcCheckConfig(config));

				await expectFreshLinterCheck(workspace, {
					configFiles: [".oxlintrc.json", ".oxfmtrc.json"],
					devDependencies: ["oxlint", "oxfmt"],
					absentConfigFiles: ["biome.json"],
					absentDevDependencies: ["@biomejs/biome"],
				});
			});
		},
		600_000,
	);
});
