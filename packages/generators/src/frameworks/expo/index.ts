import {
	defineFramework,
	defineTemplate,
	ensureAppModule,
	ensuredModuleTarget,
	type FrameworkDefinition,
	leafTextFile,
	projectTarget,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceScripts,
	type TemplateDefinition,
} from "@ryuugg/core";
import { envFileLine } from "../../data/providers";
import { deps } from "../../deps";
import { appOrigin } from "../../origins";
import { pmRun } from "../../pm";
import {
	type Catalogued,
	catalogued,
	type FrameworkCatalogText,
} from "../../registry/types";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { templates } from "../../template";
import { catalogRef } from "../../versions";
import { frameworkRecipes } from "../templates";

export const expoFramework: Catalogued<
	FrameworkDefinition<"expo">,
	FrameworkCatalogText
> = catalogued(
	defineFramework({
		id: "expo",
		configFile: "app.json",
		clientEnvPrefix: "EXPO_PUBLIC_",
		buildOutputs: [],
		ignoreDirs: [".expo/"],
		name: "Expo",
		sourceRoot: "src",
		slots: ["layout", "page"],
		tsconfigPreset: {
			name: "expo",
			content: {
				$schema: "https://json.schemastore.org/tsconfig",
				display: "Expo",
				compilerOptions: {
					noUncheckedIndexedAccess: true,
					strict: true,
				},
			},
		},
	}),
	{
		category: "mobile",
		description:
			"Forge's first-party Expo framework for managed React Native mobile applications.",
		keywords: ["app", "expo", "framework", "mobile", "react-native"],
		summary: "Managed Expo mobile app host.",
	},
);

const expoBaseTemplate: Catalogued<
	TemplateDefinition<ResolvedForgeConfig, "expo/base", "expo">
> = catalogued(
	defineTemplate({
		id: "expo/base",
		framework: "expo",
		name: "Base",
		version: 1,
		category: "mobile",
		dependencies: [
			{ id: "root", type: "addon" },
			{ id: "typescript", type: "addon" },
		],
		when: (config) => config.mobile === "expo",
		contribute: ({ config }) => buildContributions(config),
	}),
	{
		description:
			"A production-ready Expo base template that composes with Forge server addons.",
		keywords: ["base", "expo", "mobile", "react-native", "template"],
		summary: "Base Expo mobile template.",
	},
);

export function expoScheme(slug: string): string {
	const scheme = slug.toLowerCase().replaceAll(/[^a-z0-9+.-]/g, "");
	return /^[a-z]/.test(scheme) ? scheme : `app-${scheme}`;
}

function buildContributions(config: ResolvedForgeConfig) {
	const slug = config.slug;
	const pm = config.pm;
	const origin = appOrigin(config);
	const useNativewind = config.nativeStyleFramework === "nativewind";
	return [
		ensureAppModule("mobile", "apps/mobile", {
			framework: "expo",
			template: { id: "expo/base", version: 1 },
			slots: {
				layout: "src/app/_layout.tsx",
				page: "src/app/index.tsx",
			},
		}),
		surfaceJson(ensuredModuleTarget("mobile"), "packageJson", {
			name: `@${slug}/mobile`,
			version: "0.1.0",
			private: true,
			main: "expo-router/entry",
		}),
		surfaceJson(ensuredModuleTarget("mobile"), "tsconfig", {
			extends: ["expo/tsconfig.base", `@${slug}/tsconfig/expo.json`],
			compilerOptions: { paths: { "@/*": ["./src/*"] } },
			include: ["**/*.ts", "**/*.tsx", ".expo/types/**/*.ts", "expo-env.d.ts"],
			exclude: ["node_modules"],
		}),
		surfaceDependencies(ensuredModuleTarget("mobile"), "packageJson", [
			{ ...deps.expo, type: "dependencies" },
			{ ...deps.expoConstants, type: "dependencies" },
			{ ...deps.expoLinking, type: "dependencies" },
			{ ...deps.expoRouter, type: "dependencies" },
			{ ...deps.reactNativeSafeAreaContext, type: "dependencies" },
			{ ...deps.reactNativeScreens, type: "dependencies" },
			{ ...catalogRef("react", config), type: "dependencies" },
			{ ...deps.reactNative, type: "dependencies" },
			{ ...deps.t3OssEnvCore, type: "dependencies" },
			{ ...deps.zod, type: "dependencies" },
			{
				name: `@${slug}/tsconfig`,
				version: "workspace:*",
				type: "devDependencies",
			},
			{ ...deps.dotenvCli, type: "devDependencies" },
			{ ...deps.typesReact, type: "devDependencies" },
			{ ...deps.typescript, type: "devDependencies" },
		]),
		surfaceScripts(ensuredModuleTarget("mobile"), "packageJson", {
			android: pmRun(pm, "with-env", "expo run:android"),
			dev: pmRun(pm, "with-env", "expo start"),
			ios: pmRun(pm, "with-env", "expo run:ios"),
			typecheck: "tsc --noEmit",
			"with-env": "dotenv -e ../../.env --",
		}),
		surfaceLines(
			projectTarget(),
			"rootEnv",
			[envFileLine("EXPO_PUBLIC_SERVER_URL", origin)],
			{ section: "Expo" },
		),
		surfaceLines(
			projectTarget(),
			"rootEnvExample",
			[
				"# Physical devices need your machine's LAN IP instead of localhost.",
				envFileLine("EXPO_PUBLIC_SERVER_URL", origin),
			],
			{ section: "Expo" },
		),
		leafTextFile(
			ensuredModuleTarget("mobile"),
			"app.json",
			templates.render(frameworkRecipes["expo/app.json"], {
				SCHEME: expoScheme(slug),
				SLUG: slug,
			}),
		),
		leafTextFile(
			ensuredModuleTarget("mobile"),
			"src/app/_layout.tsx",
			templates.render(frameworkRecipes["expo/src/app/_layout.tsx"], {
				GLOBAL_CSS_IMPORT: useNativewind
					? '\nimport "../../global.css";\n'
					: "",
			}),
		),
		leafTextFile(
			ensuredModuleTarget("mobile"),
			"src/app/index.tsx",
			templates.render(
				frameworkRecipes[
					useNativewind
						? "expo/src/app/index.nativewind.tsx"
						: "expo/src/app/index.tsx"
				],
				{},
			),
		),
		leafTextFile(
			ensuredModuleTarget("mobile"),
			"env.ts",
			templates.render(frameworkRecipes["expo/env.ts"], {
				SERVER_ORIGIN: origin,
			}),
		),
	];
}

export default expoBaseTemplate;
