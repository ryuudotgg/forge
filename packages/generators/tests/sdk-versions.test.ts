import type { PackageManager } from "@ryuugg/core";
import sdkModules from "expo/bundledNativeModules.json";
import expo from "expo/package.json";
import { describe, expect, it } from "vitest";
import { catalogRef, versions } from "../src/versions";
import { readPnpmCatalog } from "../src/workspace/pnpm-workspace-file";
import { plannedProject } from "./planner-harness";

describe("SDK catalog updates", () => {
	it("matches the installed Expo SDK and its bundled native modules", async () => {
		const plan = await plannedProject({
			authentication: "better-auth",
			backend: "hono",
			database: "sqlite",
			mobile: "expo",
			nativeStyleFramework: "nativewind",
			orm: "drizzle",
			platforms: ["web", "mobile"],
			web: "nextjs",
		});

		const yaml = plan.writes.find(
			(write) => write.path === "pnpm-workspace.yaml",
		)?.content;

		if (yaml === undefined)
			throw new Error("Missing Expo Workspace: pnpm-workspace.yaml");

		const catalog = Object.fromEntries(
			readPnpmCatalog(yaml).map((entry) => [entry.name, entry.version]),
		);

		expect(catalog).toMatchObject({
			expo: expo.version,
			"expo-constants": sdkModules["expo-constants"],
			"expo-linking": sdkModules["expo-linking"],
			"expo-router": sdkModules["expo-router"],
			"expo-secure-store": sdkModules["expo-secure-store"],
			react: sdkModules.react,
			"react-dom": sdkModules["react-dom"],
			"react-native": sdkModules["react-native"],
			"@react-native/metro-config": sdkModules["react-native"],
			"react-native-reanimated": sdkModules["react-native-reanimated"],
			"react-native-safe-area-context":
				sdkModules["react-native-safe-area-context"],
			"react-native-screens": sdkModules["react-native-screens"],
			"react-native-worklets": sdkModules["react-native-worklets"],
		});
	});

	it("preserves independently updated React versions for web-only projects", () => {
		expect(catalogRef("react", { web: "nextjs" }).version).toBe(
			versions.react.version,
		);

		expect(catalogRef("reactDom", { web: "nextjs" }).version).toBe(
			versions.reactDom.version,
		);

		expect(catalogRef("react").version).toBe(versions.react.version);
		expect(catalogRef("reactDom").version).toBe(versions.reactDom.version);
	});

	it.each<PackageManager>(["pnpm", "npm"])(
		"keeps mobile, web, and shared React dependencies aligned with %s",
		async (packageManager) => {
			const plan = await plannedProject({
				backend: "hono",
				mobile: "expo",
				name: "Acme",
				packageManager,
				platforms: ["web", "mobile"],
				runtime: "Node.js",
				slug: "acme",
				style: "tailwind",
				web: "nextjs",
			});

			const specifier = (name: "react" | "react-dom") =>
				packageManager === "pnpm" ? "catalog:" : sdkModules[name];

			for (const path of [
				"apps/mobile/package.json",
				"apps/web/package.json",
				"packages/ui/package.json",
			]) {
				const write = plan.writes.find((entry) => entry.path === path);
				if (write === undefined)
					throw new Error(`Missing Package Write: ${path}`);

				const packageJson: unknown = JSON.parse(write.content);
				expect(packageJson).toMatchObject({
					dependencies: { react: specifier("react") },
				});

				if (path !== "apps/mobile/package.json")
					expect(packageJson).toMatchObject({
						dependencies: { "react-dom": specifier("react-dom") },
					});
			}

			if (packageManager === "pnpm") {
				const workspace = plan.writes.find(
					(entry) => entry.path === "pnpm-workspace.yaml",
				);

				expect(workspace?.content).toContain(`  react: ${sdkModules.react}\n`);
				expect(workspace?.content).toContain(
					`  react-dom: ${sdkModules["react-dom"]}\n`,
				);
			}
		},
	);
});
