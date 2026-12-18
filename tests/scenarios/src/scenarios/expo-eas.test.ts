import { readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	EasJsonAccessor,
	EasJsonUtils,
	errors,
	Platform,
} from "@expo/eas-json";
import { describe, expect, it } from "vitest";
import { expoConfig, expoRpcs, linkedExpoSettings } from "../smoke-configs";
import {
	addAddon,
	createProject,
	projectTree,
	readJson,
	removeAddon,
	runForge,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";
import { packedCli } from "../utils/packed";

const path = "apps/mobile/eas.json";
const plain = { ...expoConfig("trpc"), addons: [] };

describe("expo-eas", () => {
	it.each(expoRpcs)(
		"resolves internal and store builds for %s",
		async (rpc) => {
			await withScenarioWorkspace("eas", async (workspace) => {
				await createProject(workspace, expoConfig(rpc));
				const root = workspace.projectRoot;
				const accessor = EasJsonAccessor.fromProjectPath(
					join(root, "apps/mobile"),
				);

				const settings = await accessor.readAsync();
				expect(settings.submit).toBeUndefined();
				expect(settings.cli?.version).toMatch(/^\d+\.\d+\.\d+$/);
				expect(Object.keys(settings.build ?? {}).sort()).toEqual([
					"preview",
					"production",
				]);

				for (const platform of [Platform.IOS, Platform.ANDROID])
					for (const [name, expected] of Object.entries({
						preview: { distribution: "internal", environment: "preview" },
						production: {
							distribution: "store",
							environment: "production",
							autoIncrement: true,
						},
					})) {
						const profile = await EasJsonUtils.getBuildProfileAsync(
							accessor,
							platform,
							name,
						);

						expect(profile).toMatchObject(expected);
						expect(profile.channel).toBeUndefined();
						expect(profile.env).toBeUndefined();
					}

				const readme = await readFile(join(root, "README.md"), "utf8");
				const section = readme.split("## EAS Build")[1]?.split("\n## ")[0];
				for (const setting of [
					"apps/mobile",
					`pnpm dlx eas-cli@${settings.cli?.version}`,
					"expo.owner",
					"expo.ios.bundleIdentifier",
					"expo.android.package",
					"eas init --id",
					"expo.extra.eas.projectId",
					"EXPO_PUBLIC_SERVER_URL",
					"eas build --profile preview --platform all",
					"eas build --profile production --platform all",
				])
					expect(section).toContain(setting);

				expect(section).not.toContain("--auto-submit");
			});
		},
	);

	it("rejects a submission setting in a build profile", async () => {
		const invalid = EasJsonAccessor.fromRawString(
			JSON.stringify({ build: { production: { autoSubmit: true } } }),
		);

		await expect(
			EasJsonUtils.getBuildProfileAsync(invalid, Platform.IOS, "production"),
		).rejects.toBeInstanceOf(errors.InvalidEasJsonError);
	});

	it("refuses create and add without Expo before writing files", async () => {
		await withScenarioWorkspace("eas-web", async (workspace) => {
			const web = { web: "nextjs", backend: "self" };
			const root = workspace.projectRoot;
			await expect(
				createProject(workspace, { ...web, addons: ["expo-eas"] }),
			).rejects.toThrow(/expo-eas.*Expo/);

			expect(await projectTree(root)).toEqual({});

			await createProject(workspace, web);
			const before = await projectTree(root);
			await expect(addAddon(root, "expo-eas")).rejects.toThrow(
				/expo-eas.*Expo/,
			);

			expect(await projectTree(root)).toEqual(before);
		});
	});

	it("previews, adds, updates and removes profiles with the packaged CLI", async () => {
		await withScenarioWorkspace("eas-packed", async (workspace) => {
			const root = workspace.projectRoot;
			const cli = await packedCli(workspace);
			await createProject(workspace, plain, cli);
			const before = await projectTree(root);
			expect(before[path]).toBeUndefined();
			const preview = await runForge(
				root,
				["add", "expo-eas", "--dry-run"],
				cli,
			);

			expect(preview.stdout).toContain(path);
			expect(await projectTree(root)).toEqual(before);

			await addAddon(root, "expo-eas", cli);
			const added = await projectTree(root);
			expect(added[path]).toBeDefined();
			expect(added["README.md"]).not.toBe(before["README.md"]);
			await expect(addAddon(root, "vercel-web", cli)).rejects.toThrow(
				/vercel-web.*expo-eas/,
			);

			expect(await projectTree(root)).toEqual(added);

			await updateProject(root, cli);
			const updated = await projectTree(root);
			await updateProject(root, cli);
			expect(await projectTree(root)).toEqual(updated);

			await removeAddon(root, "expo-eas", cli);
			const removed = await projectTree(root);
			expect(removed[path]).toBeUndefined();
			expect(removed["README.md"]).toBe(before["README.md"]);

			for (const file of [
				"apps/mobile/app.json",
				"apps/mobile/package.json",
				"package.json",
				"pnpm-workspace.yaml",
			]) {
				expect(added[file], file).toBe(before[file]);
				expect(removed[file], file).toBe(before[file]);
			}
		});
	});

	it("protects existing profiles, linked app settings and signing files", async () => {
		await withScenarioWorkspace("eas-linked", async (workspace) => {
			const root = workspace.projectRoot;
			await createProject(workspace, plain);

			const file = join(root, path);
			await writeJson(file, { build: { custom: {} } });
			const before = await projectTree(root);

			await expect(addAddon(root, "expo-eas")).rejects.toThrow(path);
			expect(await projectTree(root)).toEqual(before);
			await rm(file);

			await symlink("missing.json", file);
			await expect(addAddon(root, "expo-eas")).rejects.toThrow(path);
			await rm(file);

			const app = join(root, "apps/mobile/app.json");
			const { expo } = await readJson<{ expo: Record<string, unknown> }>(app);
			await writeJson(app, { expo: { ...expo, ...linkedExpoSettings } });
			await writeFile(join(root, "apps/mobile/release.jks"), "owner keystore");
			await writeJson(join(root, "apps/mobile/credentials.json"), {
				android: { keystore: { keystorePath: "release.jks" } },
			});

			const linked = await projectTree(root);

			await addAddon(root, "expo-eas");
			const settings = await readJson<{ build: Record<string, unknown> }>(file);
			await writeJson(file, {
				...settings,
				build: {
					...settings.build,
					preview: { distribution: "internal", ios: { simulator: true } },
				},
			});

			const edited = await projectTree(root);

			await updateProject(root);
			const updated = await projectTree(root);
			await removeAddon(root, "expo-eas");
			const removed = await projectTree(root);
			for (const tree of [updated, removed]) {
				expect(tree[path]).toBe(edited[path]);

				for (const name of ["app.json", "release.jks", "credentials.json"]) {
					const key = `apps/mobile/${name}`;
					expect(tree[key], key).toBe(linked[key]);
				}
			}
		});
	});
});
