import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Schema, SemVerRange } from "effect";
import { describe, expect, it } from "vitest";
import { expoConfig, expoRpcs, linkedExpoSettings } from "../smoke-configs";
import {
	createProject,
	expectInstallBuildAndTypecheck,
	expectRun,
	forgeEnvironment,
	pathExists,
	readJson,
	runCommand,
	type ScenarioProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";
import {
	addExpoRpcProbeRoute,
	expectBundledNativeWindStyles,
	expectNativeOrpcClientBundle,
	readGeneratedEnv,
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

				await addExpoRpcProbeRoute(workspace.projectRoot, rpc);
				const mobile = join(workspace.projectRoot, "apps/mobile");
				const { AUTH_SECRET } = await readGeneratedEnv(workspace.projectRoot);
				if (!AUTH_SECRET)
					throw new Error("Missing Expo Fixture Secret: AUTH_SECRET");

				const credentials = {
					AUTH_SECRET,
					POLAR_ACCESS_TOKEN: "private-polar-token",
					POLAR_WEBHOOK_SECRET: "private-polar-webhook",
					DATABASE_URL: "file:private-database.db",
				};

				const env = {
					...forgeEnvironment(workspace.workspaceRoot),
					...credentials,
					EXPO_PUBLIC_SERVER_URL: "https://api.example.test",
				};

				function expectNoSecretValues(output: string) {
					for (const [key, value] of Object.entries(credentials))
						expect(output.includes(value), `${key} value in Expo output`).toBe(
							false,
						);
				}

				function expectPublicConfig(output: string) {
					expectNoSecretValues(output);

					for (const key of Object.keys(credentials))
						expect(output.includes(key), `${key} in Expo config`).toBe(false);
				}

				async function publicConfig() {
					const config = await runCommand(
						"pnpm",
						["exec", "expo", "config", "--type", "public", "--json"],
						{ cwd: mobile, env },
					);

					expect(config.exitCode, config.stderr).toBe(0);
					expectPublicConfig(config.stdout);
					return JSON.parse(config.stdout);
				}

				const app = await publicConfig();
				expect(app).toMatchObject({ slug: "acme" });

				for (const key of [
					"owner",
					"extra.eas.projectId",
					"ios.bundleIdentifier",
					"android.package",
				])
					expect(app).not.toHaveProperty(key);

				const path = join(mobile, "app.json");
				const { expo } = await readJson<{ expo: Record<string, unknown> }>(
					path,
				);

				await writeJson(path, { expo: { ...expo, ...linkedExpoSettings } });
				expect(await publicConfig()).toMatchObject(linkedExpoSettings);

				expectPublicConfig(await readFile(join(mobile, "eas.json"), "utf8"));

				for (const platform of ["ios", "android"] satisfies Array<
					"ios" | "android"
				>) {
					const bundle = await expectBundledNativeWindStyles(
						workspace,
						platform,
						env,
					);

					expectNoSecretValues(bundle);
					expect(bundle.includes(env.EXPO_PUBLIC_SERVER_URL)).toBe(true);
					if (rpc === "orpc") expectNativeOrpcClientBundle(bundle);
				}
			});
		},
		600_000,
	);
});
