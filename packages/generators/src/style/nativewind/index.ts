import {
	defineAddon,
	ensuredModuleTarget,
	leafTextFile,
	moduleCapabilities,
	surfaceDependencies,
	surfaceJson,
	templateModuleTarget,
} from "@ryuugg/core";
import { deps } from "../../deps";
import { catalogued } from "../../registry/types";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { templates } from "../../template";
import { styleRecipes } from "../templates";

const nativewind = defineAddon<ResolvedForgeConfig, "nativewind", "expo">({
	id: "nativewind",
	name: "NativeWind",
	version: "0.1.0",
	category: "nativeStyle",
	exclusive: true,
	dependencies: [{ id: "expo/base", type: "template" }],
	targetMode: "single",
	compatibility: { app: { frameworks: ["expo"] } },
	when: (config) =>
		config.mobile === "expo" && config.nativeStyleFramework === "nativewind",
	contribute: () => [
		moduleCapabilities(templateModuleTarget("expo/base", 1), ["nativewind"]),
		surfaceDependencies(ensuredModuleTarget("mobile"), "packageJson", [
			{ ...deps.nativewind, type: "dependencies" },
			{ ...deps.reactNativeCss, type: "dependencies" },
			{ ...deps.reactNativeReanimated, type: "dependencies" },
			{ ...deps.reactNativeWorklets, type: "dependencies" },
			{ ...deps.reactNativeMetroConfig, type: "devDependencies" },
			{ ...deps.tailwindcss, type: "devDependencies" },
			{ ...deps.tailwindPostcss, type: "devDependencies" },
		]),
		surfaceJson(ensuredModuleTarget("mobile"), "tsconfig", {
			include: ["nativewind-env.d.ts"],
		}),
		leafTextFile(
			ensuredModuleTarget("mobile"),
			"global.css",
			templates.render(styleRecipes["nativewind/global.css"], {}),
		),
		leafTextFile(
			ensuredModuleTarget("mobile"),
			"metro.config.js",
			templates.render(styleRecipes["nativewind/metro.config.js"], {}),
		),
		leafTextFile(
			ensuredModuleTarget("mobile"),
			"postcss.config.mjs",
			templates.render(styleRecipes["nativewind/postcss.config.mjs"], {}),
		),
		leafTextFile(
			ensuredModuleTarget("mobile"),
			"nativewind-env.d.ts",
			templates.render(styleRecipes["nativewind/nativewind-env.d.ts"], {}),
		),
	],
});

export default catalogued(nativewind, {
	description: "Adds NativeWind v5 styling to the Expo mobile app.",
	keywords: ["expo", "nativewind", "react-native", "styles"],
	summary: "Add NativeWind styling to the Expo app.",
});
