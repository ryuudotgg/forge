import { installHook, pmRun } from "../pm";
import type { ViteApp, ViteWebFrameworkSpec } from "./vite-web";

export function tanstackScripts(app: ViteApp) {
	const pm = app.config.pm;
	const port = app.instance.port;
	return {
		build: pmRun(pm, "with-env", "vite build"),
		dev: pmRun(pm, "with-env", `vite dev --port ${port} --strictPort`),
		"generate-routes": "tsr generate",
		postinstall: installHook(
			"@tanstack/router-cli",
			pmRun(pm, "generate-routes"),
		),
		pretypecheck: pmRun(pm, "generate-routes"),
		preview: pmRun(pm, "with-env", `vite preview --port ${port} --strictPort`),
		typecheck: "tsc --noEmit",
		"with-env": "dotenv -e ../../.env --",
	};
}

export const tanstackShared = {
	configFile: "vite.config.ts",
	buildOutputs: ["dist/**"],
	ignoreDirs: [".tanstack/"],
	sourceRoot: "src",
	compilerOptions: {
		allowImportingTsExtensions: true,
		declaration: false,
		declarationMap: false,
		jsx: "react-jsx",
		noEmit: true,
		types: ["vite/client"],
	},
	packageJson: { imports: { "#/*": "./src/*" } },
	tsconfig: {
		include: ["src/**/*.ts", "src/**/*.tsx", "vite.config.ts"],
		exclude: ["node_modules", "dist", ".tanstack"],
	},
} satisfies Partial<ViteWebFrameworkSpec<"tanstack-router" | "tanstack-start">>;
