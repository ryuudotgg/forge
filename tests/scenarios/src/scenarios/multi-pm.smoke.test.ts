import { describe, it } from "vitest";
import { multiPmCases, multiPmConfig } from "../smoke-configs";
import {
	createProject,
	expectInstallAndTypecheck,
	withScenarioWorkspace,
} from "../utils/harness";

describe.runIf(process.env.FORGE_SMOKE === "1")("multi-pm smoke", () => {
	it.each(multiPmCases)(
		"installs and typechecks %s %s project",
		async (_article, pm, packageManager) => {
			await withScenarioWorkspace(`smoke-${pm}`, async (workspace) => {
				await createProject(workspace, multiPmConfig(packageManager), {
					install: true,
				});

				await expectInstallAndTypecheck(workspace, pm);
			});
		},
		600_000,
	);
});
