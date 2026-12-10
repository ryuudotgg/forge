import {
	defineFramework,
	defineTemplate,
	ensureAppModule,
	ensuredModuleTarget,
	type FrameworkDefinition,
	leafTextFile,
	surfaceDependencies,
	surfaceJson,
	surfaceScripts,
	surfaceText,
	type TemplateDefinition,
} from "@ryuugg/core";
import type { ForgeConfig } from "../../config";
import { deps } from "../../deps";
import { viteServerEnvMarkers } from "../../origins";
import { installHook, pmRun, resolvePackageManager } from "../../pm";
import type {
	FirstPartyFrameworkMetadata,
	FirstPartyTemplateMetadata,
} from "../../registry/types";
import { rpcDescriptor, rpcProviderTemplate } from "../../rpc";
import { interpolate, readTemplate } from "../../template";
import { webRootMarkers, webUiDependencies, webUiPaths } from "../../ui/web";
import { catalogRef, typesNodeRef } from "../../versions";
import {
	type WebAppInstance,
	webAppInstances,
	webAppRenderConfig,
} from "../../web-apps";
import { homeScreenContributions } from "../home-screen";

const tanstackRouterSlots = {
	layout: "src/routes/__root.tsx",
	page: "src/routes/index.tsx",
};

export const tanstackRouterFramework: FrameworkDefinition<"tanstack-router"> =
	defineFramework({
		id: "tanstack-router",
		configFile: "vite.config.ts",
		clientEnvPrefix: "VITE_",
		buildOutputs: ["dist/**"],
		ignoreDirs: [".tanstack/"],
		name: "TanStack Router",
		sourceRoot: "src",
		slots: Object.keys(tanstackRouterSlots),
		tsconfigPreset: {
			name: "tanstack-router",
			content: {
				$schema: "https://json.schemastore.org/tsconfig",
				display: "TanStack Router",
				extends: "./base.json",
				compilerOptions: {
					allowImportingTsExtensions: true,
					declaration: false,
					declarationMap: false,
					jsx: "react-jsx",
					noEmit: true,
					types: ["vite/client"],
				},
			},
		},
	});

export const tanstackRouterFrameworkMetadata: FirstPartyFrameworkMetadata = {
	description:
		"Forge's first-party TanStack Router host framework for client-only single-page apps with managed app surfaces and slot-aware rendering.",
	experimental: false,
	hidden: false,
	id: "tanstack-router",
	keywords: ["app", "framework", "react", "router", "spa", "tanstack", "web"],
	kind: "framework",
	name: "TanStack Router",
	summary: "Managed TanStack Router single-page app host.",
};

const tanstackRouterBaseTemplate: TemplateDefinition<
	ForgeConfig,
	"tanstack-router/base",
	"tanstack-router"
> = defineTemplate({
	id: "tanstack-router/base",
	framework: "tanstack-router",
	name: "Base",
	version: 1,
	category: "web",
	dependencies: [
		{ id: "root", type: "addon" },
		{ id: "typescript", type: "addon" },
	],
	when: (config) =>
		webAppInstances(config).some(
			(instance) => instance.framework === "tanstack-router",
		),
	contribute: ({ commandVersions, config }) =>
		webAppInstances(config)
			.filter((instance) => instance.framework === "tanstack-router")
			.flatMap((instance) =>
				buildContributions(config, instance, commandVersions),
			),
});

export const tanstackRouterBaseTemplateMetadata: FirstPartyTemplateMetadata = {
	description:
		"A production-ready TanStack Router single-page app base template that composes cleanly with Forge addons.",
	experimental: false,
	hidden: false,
	id: "tanstack-router/base",
	keywords: ["base", "router", "spa", "starter", "tanstack", "template", "web"],
	kind: "template",
	name: "Base",
	summary: "Base TanStack Router template.",
};

function buildContributions(
	config: ForgeConfig,
	instance: WebAppInstance,
	commandVersions: Readonly<Record<string, string>>,
) {
	const renderConfig = webAppRenderConfig(config, instance);
	const slug = config.slug ?? "my-app";
	const projectName = config.name ?? slug;
	const pm = resolvePackageManager(config);
	const useTailwind = config.style === "tailwind";
	const vars = {
		PROJECT_NAME: projectName,
		SLUG: slug,
		...webRootMarkers(config, "tanstack-router"),
		"// __TAILWIND_IMPORT__\n": useTailwind
			? 'import tailwindcss from "@tailwindcss/vite";\n'
			: "",
		"    __TAILWIND_PLUGIN__\n": useTailwind ? "    tailwindcss(),\n" : "",
	};

	const rpc = rpcDescriptor(renderConfig);
	const providersTemplate = readTemplate(
		"frameworks/tanstack-router/src/providers.tsx",
	);

	const providers = interpolate(
		renderConfig.rpc === undefined
			? providersTemplate
			: rpcProviderTemplate(providersTemplate, renderConfig.rpc),
		{
			"// __TRPC_IMPORT__\n":
				rpc !== undefined
					? `import { ${rpc.client.component} } from "${rpc.client.module}";\n`
					: "",
			"  // __TRPC_ENTRY__\n":
				rpc !== undefined ? `  ${config.rpc}: ${rpc.client.component},\n` : "",
		},
	);

	const webPackageJson: Record<string, unknown> = {
		name: instance.packageName,
		version: "0.1.0",
		private: true,
		type: "module",
		imports: { "#/*": "./src/*" },
	};

	const webTsconfig: Record<string, unknown> = {
		extends: `@${slug}/tsconfig/tanstack-router.json`,
		compilerOptions: {
			paths: {
				"@/*": ["./src/*"],
				...webUiPaths(config),
			},
		},
		include: ["src/**/*.ts", "src/**/*.tsx", "vite.config.ts"],
		exclude: ["node_modules", "dist", ".tanstack"],
	};

	const appDeps: Array<{
		name: string;
		version: string;
		catalog?: string;
		type: "dependencies" | "devDependencies";
	}> = [
		...webUiDependencies(config),
		{ ...deps.tanstackReactRouter, type: "dependencies" },
		{ ...catalogRef("react", config), type: "dependencies" },
		{ ...catalogRef("reactDom", config), type: "dependencies" },
		{ ...deps.nextThemes, type: "dependencies" },
		{ ...deps.t3OssEnvCore, type: "dependencies" },
		{ ...deps.zod, type: "dependencies" },
		{
			name: `@${slug}/tsconfig`,
			version: "workspace:*",
			type: "devDependencies",
		},
		{ ...deps.tanstackRouterCli, type: "devDependencies" },
		{ ...deps.tanstackRouterPlugin, type: "devDependencies" },
		{ ...deps.vite, type: "devDependencies" },
		{ ...deps.viteReact, type: "devDependencies" },
		{ ...typesNodeRef(commandVersions), type: "devDependencies" },
		{ ...deps.typesReact, type: "devDependencies" },
		{ ...deps.typesReactDom, type: "devDependencies" },
		{ ...deps.dotenvCli, type: "devDependencies" },
		{ ...deps.typescript, type: "devDependencies" },
	];

	return [
		ensureAppModule(instance.key, instance.root, {
			framework: "tanstack-router",
			template: { id: "tanstack-router/base", version: 1 },
			slots: instance.primary
				? tanstackRouterSlots
				: {
						layout: tanstackRouterSlots.layout,
						page: tanstackRouterSlots.page,
					},
			...(instance.role === undefined ? {} : { role: instance.role }),
		}),

		surfaceText(
			ensuredModuleTarget(instance.key),
			"layout",
			interpolate(
				readTemplate("frameworks/tanstack-router/src/routes/__root.tsx"),
				vars,
			),
			{ priority: 0 },
		),
		surfaceText(
			ensuredModuleTarget(instance.key),
			"page",
			interpolate(
				readTemplate("frameworks/tanstack-router/src/routes/index.tsx"),
				vars,
			),
			{ priority: 0 },
		),
		...homeScreenContributions(
			config,
			instance,
			tanstackRouterFramework.sourceRoot,
		),
		surfaceText(
			ensuredModuleTarget(instance.key),
			"frameworkConfig",
			interpolate(
				readTemplate("frameworks/tanstack-router/vite.config.ts"),
				vars,
			),
		),
		surfaceJson(ensuredModuleTarget(instance.key), "tsconfig", webTsconfig),
		surfaceJson(
			ensuredModuleTarget(instance.key),
			"packageJson",
			webPackageJson,
		),
		surfaceDependencies(
			ensuredModuleTarget(instance.key),
			"packageJson",
			appDeps,
		),
		surfaceScripts(ensuredModuleTarget(instance.key), "packageJson", {
			build: pmRun(pm, "with-env", "vite build"),
			dev: pmRun(
				pm,
				"with-env",
				`vite dev --port ${instance.port} --strictPort`,
			),
			"generate-routes": "tsr generate",
			postinstall: installHook(
				"@tanstack/router-cli",
				pmRun(pm, "generate-routes"),
			),
			pretypecheck: pmRun(pm, "generate-routes"),
			preview: pmRun(
				pm,
				"with-env",
				`vite preview --port ${instance.port} --strictPort`,
			),
			typecheck: "tsc --noEmit",
			"with-env": "dotenv -e ../../.env --",
		}),

		leafTextFile(
			ensuredModuleTarget(instance.key),
			"env.ts",
			interpolate(
				readTemplate("frameworks/tanstack-router/env.ts"),
				viteServerEnvMarkers(config, instance),
			),
		),
		leafTextFile(
			ensuredModuleTarget(instance.key),
			"index.html",
			interpolate(readTemplate("frameworks/tanstack-router/index.html"), vars),
		),
		leafTextFile(
			ensuredModuleTarget(instance.key),
			"src/main.tsx",
			readTemplate("frameworks/tanstack-router/src/main.tsx"),
		),
		leafTextFile(
			ensuredModuleTarget(instance.key),
			"src/providers.tsx",
			providers,
		),
		leafTextFile(
			ensuredModuleTarget(instance.key),
			"src/router.tsx",
			readTemplate("frameworks/tanstack-router/src/router.tsx"),
		),
		leafTextFile(
			ensuredModuleTarget(instance.key),
			"src/routeTree.gen.ts",
			readTemplate("frameworks/tanstack-router/src/routeTree.gen.ts"),
			{ update: "write-once", generated: true },
		),
		leafTextFile(
			ensuredModuleTarget(instance.key),
			"public/favicon.svg",
			readTemplate("frameworks/favicon.svg"),
			{ update: "starter" },
		),
	];
}

export default tanstackRouterBaseTemplate;
