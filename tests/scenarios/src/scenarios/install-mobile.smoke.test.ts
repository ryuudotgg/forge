import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expoConfig, expoRpcs } from "../smoke-configs";
import {
	createProject,
	expectInstallBuildAndTypecheck,
	pathExists,
	withScenarioWorkspace,
} from "../utils/harness";
import {
	addExpoOrpcProbeRoute,
	expectBundledNativeWindStyles,
	expectNativeOrpcClientBundle,
} from "../utils/install-smoke";

describe.runIf(process.env.FORGE_SMOKE === "1")("install smoke", () => {
	// Next.js covers the other package managers so CI only builds Expo with pnpm.
	it.each(expoRpcs)(
		"installs, builds, and typechecks an Expo project with %s",
		async (rpc) => {
			await withScenarioWorkspace(`smoke-expo-${rpc}`, async (workspace) => {
				await createProject(workspace, expoConfig(rpc));

				await expectInstallBuildAndTypecheck(workspace, "pnpm");
				expect(
					await pathExists(
						join(workspace.projectRoot, "apps/mobile/forge.json"),
					),
				).toBe(true);

				if (rpc === "orpc") await addExpoOrpcProbeRoute(workspace.projectRoot);

				const bundle = await expectBundledNativeWindStyles(workspace);
				if (rpc === "orpc") expectNativeOrpcClientBundle(bundle);
			});
		},
		600_000,
	);
});
