import {
	defineAddon,
	ensuredModuleTarget,
	ensurePackageModule,
	leafTextFile,
	surfaceDependencies,
	surfaceJson,
} from "@ryuugg/core";
import type { ForgeConfig } from "../config";
import { deps } from "../deps";
import { pmDlx, resolvePackageManager } from "../pm";
import type { FirstPartyAddonMetadata } from "../registry/types";
import { catalogRef, typesNodeRef } from "../versions";
import { renderUiTemplate } from "./shared";
import { hasUiPackage } from "./web";

const uiComponents = ["button", "input", "label"] as const;

const ui = defineAddon<ForgeConfig, "ui">({
	id: "ui",
	name: "UI Package",
	version: "0.1.0",
	category: "ui",
	exclusive: true,
	dependencies: [{ id: "typescript", type: "addon" }],
	targetMode: "multiple",
	when: hasUiPackage,
	contribute: ({ commandVersions, config }) => {
		const slug = config.slug ?? "my-app";
		const pm = resolvePackageManager(config);

		const uiLibrary = config.uiLibrary ?? "base-ui";
		const useBaseUi = uiLibrary === "base-ui";

		const uiPackageJson = {
			name: `@${slug}/ui`,
			private: true,
			type: "module",
			exports: {
				"./globals.css": "./src/styles/globals.css",
			},
			scripts: {
				typecheck: "tsc --noEmit",
				"ui-add": pmDlx(pm, "shadcn@latest add"),
			},
		};

		const uiPackageExports = {
			exports: {
				"./hooks/*": "./src/hooks/*.ts",
				"./lib/*": "./src/lib/*.ts",
				"./*": "./src/components/*.tsx",
			},
		};

		const uiTsconfig = {
			extends: `@${slug}/tsconfig/react-library.json`,
			compilerOptions: { paths: { [`@${slug}/ui/*`]: ["./src/*"] } },
			include: ["."],
			exclude: ["node_modules", "dist"],
		};

		const uiDeps: Array<{
			name: string;
			version: string;
			catalog?: string;
			type: "dependencies" | "devDependencies" | "peerDependencies";
		}> = [
			{ ...deps.cn, type: "dependencies" },
			{ ...deps.classVarianceAuthority, type: "dependencies" },
			{ ...catalogRef("react", config), type: "dependencies" },
			{ ...catalogRef("reactDom", config), type: "dependencies" },
			{ ...deps.nextThemes, type: "dependencies" },
			{ ...deps.sonner, type: "dependencies" },
			{ ...deps.inputOtp, type: "dependencies" },
			{ ...deps.zod, type: "dependencies" },
			{ ...deps.twAnimateCss, type: "dependencies" },
			{
				name: `@${slug}/tsconfig`,
				version: "workspace:*",
				type: "devDependencies",
			},
			{ ...typesNodeRef(commandVersions), type: "devDependencies" },
			{ ...deps.typesReact, type: "devDependencies" },
			{ ...deps.typesReactDom, type: "devDependencies" },
			{ ...deps.typescript, type: "devDependencies" },
			{ ...deps.tailwindcss, type: "devDependencies" },
			{ ...deps.shadcn, type: "devDependencies" },
		];

		if (useBaseUi) uiDeps.push({ ...deps.baseUiReact, type: "dependencies" });

		return [
			ensurePackageModule("ui", "packages/ui", {
				packageType: "library",
				template: { id: "ui", version: 1 },
				capabilities: ["react", "ui", "tailwind"],
				slots: {
					globalsCss: "src/styles/globals.css",
					utils: "src/lib/utils.ts",
				},
			}),
			surfaceJson(ensuredModuleTarget("ui"), "packageJson", uiPackageJson),
			surfaceJson(ensuredModuleTarget("ui"), "packageJson", uiPackageExports, {
				priority: 2,
			}),
			surfaceJson(ensuredModuleTarget("ui"), "tsconfig", uiTsconfig),
			surfaceDependencies(ensuredModuleTarget("ui"), "packageJson", uiDeps),

			leafTextFile(
				ensuredModuleTarget("ui"),
				"src/lib/utils.ts",
				renderUiTemplate(config, "packages/ui/src/lib/utils.ts"),
			),
			leafTextFile(
				ensuredModuleTarget("ui"),
				"src/styles/globals.css",
				renderUiTemplate(config, "packages/ui/src/styles/globals.css"),
				{ update: "starter" },
			),
			...uiComponents.map((component) =>
				leafTextFile(
					ensuredModuleTarget("ui"),
					`src/components/${component}.tsx`,
					renderUiTemplate(
						config,
						`packages/ui/src/components/${component}.tsx`,
					),
					{ update: "starter" },
				),
			),
		];
	},
});

export const uiMetadata = {
	description:
		"Creates a reusable shared UI package with managed styling and utility surfaces.",
	experimental: false,
	hidden: false,
	id: "ui",
	keywords: ["components", "design system", "react", "ui"],
	kind: "addon",
	name: "UI Package",
	summary: "Create a shared UI package.",
} as const satisfies FirstPartyAddonMetadata;

export default ui;
