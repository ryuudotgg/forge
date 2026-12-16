import { join } from "node:path";
import { Schema, SemVerRange } from "effect";
import { describe, expect, it } from "vitest";
import { expoConfig, expoRpcs } from "../smoke-configs";
import {
	createProject,
	expectInstallBuildAndTypecheck,
	expectRun,
	pathExists,
	type ScenarioProject,
	withScenarioWorkspace,
} from "../utils/harness";
import {
	addExpoOrpcProbeRoute,
	expectBundledNativeWindStyles,
	expectNativeOrpcClientBundle,
} from "../utils/install-smoke";

const readMinimatch = Schema.decodeUnknownSync(
	Schema.fromJsonString(
		Schema.Array(
			Schema.Struct({
				name: Schema.Literal("minimatch"),
				version: Schema.SemVerFromString,
			}),
		),
	),
);

async function expectExpoFingerprint(workspace: ScenarioProject) {
	const why = await expectRun(workspace, "pnpm", [
		"why",
		"-r",
		"minimatch",
		"--json",
	]);

	const vulnerable = SemVerRange.parseUnsafe(">=7.0.0 <=11.0.7");
	for (const { version } of readMinimatch(why.stdout))
		expect(SemVerRange.matches(vulnerable, version), String(version)).toBe(
			false,
		);

	const fingerprint = await expectRun(workspace, "pnpm", [
		"--dir",
		"apps/mobile",
		"exec",
		"fingerprint",
		"fingerprint:generate",
	]);

	expect(JSON.parse(fingerprint.stdout)).toMatchObject({
		hash: expect.stringMatching(/^[a-f0-9]+$/),
		sources: expect.arrayContaining([expect.any(Object)]),
	});
}

describe.runIf(process.env.FORGE_SMOKE === "1")("install smoke", () => {
	// Each framework addition gets one pnpm-only acceptance case; the
	// package-manager matrix remains Next.js-only to keep smoke cost bounded.
	it.each(expoRpcs)(
		"installs, builds, and typechecks an Expo project with %s",
		async (rpc) => {
			await withScenarioWorkspace(`smoke-expo-${rpc}`, async (workspace) => {
				await createProject(workspace, expoConfig(rpc));

				await expectInstallBuildAndTypecheck(workspace, "pnpm");
				await expectRun(workspace, "pnpm", ["peers", "check"]);
				await expectExpoFingerprint(workspace);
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
