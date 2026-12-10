import {
	defineAddon,
	formatJson,
	leafTextFile,
	projectTarget,
	surfaceJson,
} from "@ryuugg/core";
import {
	frameworksInPlay,
	frameworkTsconfigPresets,
} from "../registry/frameworks-in-play";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";

const typescript = defineAddon<ResolvedForgeConfig, "typescript">({
	id: "typescript",
	name: "TypeScript",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: () => true,
	contribute: ({ config, frameworks }) => {
		const slug = config.slug;
		const presets = frameworkTsconfigPresets(
			frameworksInPlay(config, frameworks),
		);

		const baseTsconfig = {
			$schema: "https://json.schemastore.org/tsconfig",
			display: "Default",
			compilerOptions: {
				declaration: true,
				declarationMap: true,
				esModuleInterop: true,
				incremental: false,
				isolatedModules: true,
				...(config.emailProvider === undefined ? {} : { jsx: "react-jsx" }),
				lib: ["ESNext", "DOM", "DOM.Iterable"],
				module: "ESNext",
				moduleDetection: "force",
				moduleResolution: "Bundler",
				noUncheckedIndexedAccess: true,
				resolveJsonModule: true,
				skipLibCheck: true,
				strict: true,
				target: "ESNext",
			},
		};

		const reactLibraryTsconfig = {
			$schema: "https://json.schemastore.org/tsconfig",
			display: "React Library",
			extends: "./base.json",
			compilerOptions: { jsx: "react-jsx" },
		};

		const toolingPackageJson = {
			name: `@${slug}/tsconfig`,
			private: true,
		};

		return [
			surfaceJson(projectTarget(), "rootTsconfig", {
				extends: `@${slug}/tsconfig/base.json`,
			}),
			leafTextFile(
				projectTarget(),
				"tooling/tsconfig/package.json",
				formatJson(toolingPackageJson, { compact: false }),
			),
			leafTextFile(
				projectTarget(),
				"tooling/tsconfig/base.json",
				formatJson(baseTsconfig, { compact: true }),
			),
			...presets.map((preset) =>
				leafTextFile(
					projectTarget(),
					`tooling/tsconfig/${preset.name}.json`,
					formatJson(preset.content, { compact: true }),
				),
			),
			leafTextFile(
				projectTarget(),
				"tooling/tsconfig/react-library.json",
				formatJson(reactLibraryTsconfig, { compact: true }),
			),
		];
	},
});

export default catalogued(typescript, {
	description:
		"Adds the standard TypeScript project scaffolding and managed tsconfig surfaces.",
	keywords: ["ts", "tsconfig", "typescript"],
	summary: "Add TypeScript project support.",
});
