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
import { selfHostedCorsContributions } from "../../client-cors";
import type { ForgeConfig } from "../../config";
import { deps } from "../../deps";
import { hasSecondaryClients, nextServerEnvMarkers } from "../../origins";
import { installHook, pmRun, resolvePackageManager } from "../../pm";
import { standaloneBackendInPlay } from "../../registry/backends";
import type {
	FirstPartyFrameworkMetadata,
	FirstPartyTemplateMetadata,
} from "../../registry/types";
import { rpcDescriptor } from "../../rpc";
import { interpolate, readTemplate, replaceAnchor } from "../../template";
import {
	webRootMarkers,
	webUiDependencies,
	webUiPackage,
	webUiPaths,
} from "../../ui/web";
import { catalogRef, typesNodeRef } from "../../versions";
import {
	type WebAppInstance,
	webAppInstances,
	webAppRenderConfig,
} from "../../web-apps";
import { homeScreenContributions, nextjsHomePage } from "../home-screen";

const nextjsSlots = {
	layout: "app/layout.tsx",
	page: "app/page.tsx",
	api: "app/api",
	trpc: "app/api/trpc/[trpc]/route.ts",
	auth: "app/api/auth/[...all]/route.ts",
};

export const nextjsFramework: FrameworkDefinition<"nextjs"> = defineFramework({
	id: "nextjs",
	configFile: "next.config.ts",
	clientEnvPrefix: "NEXT_PUBLIC_",
	buildOutputs: [".next/**", "!.next/cache/**"],
	ignoreDirs: [".next/", "next-env.d.ts"],
	name: "Next.js",
	sourceRoot: "",
	slots: [...Object.keys(nextjsSlots), "orpc"],
	tsconfigPreset: {
		name: "nextjs",
		content: {
			$schema: "https://json.schemastore.org/tsconfig",
			display: "Next.js",
			extends: "./base.json",
			compilerOptions: {
				declaration: false,
				declarationMap: false,
				plugins: [{ name: "next" }],
				module: "ESNext",
				moduleResolution: "Bundler",
				allowJs: true,
				jsx: "preserve",
				noEmit: true,
			},
		},
	},
});

export const nextjsFrameworkMetadata = {
	description:
		"Forge's first-party Next.js host framework with managed app surfaces and slot-aware rendering.",
	experimental: false,
	hidden: false,
	id: "nextjs",
	keywords: ["app", "framework", "next", "react", "web"],
	kind: "framework",
	name: "Next.js",
	summary: "Managed Next.js app host.",
} as const satisfies FirstPartyFrameworkMetadata;

const nextjsBaseTemplate: TemplateDefinition<
	ForgeConfig,
	"nextjs/base",
	"nextjs"
> = defineTemplate({
	id: "nextjs/base",
	framework: "nextjs",
	name: "Base",
	version: 1,
	category: "web",
	dependencies: [
		{ id: "root", type: "addon" },
		{ id: "typescript", type: "addon" },
	],
	when: (config) =>
		webAppInstances(config).some((instance) => instance.framework === "nextjs"),
	contribute: ({ commandVersions, config }) =>
		webAppInstances(config)
			.filter((instance) => instance.framework === "nextjs")
			.flatMap((instance) =>
				buildContributions(config, instance, commandVersions),
			),
});

export const nextjsBaseTemplateMetadata = {
	description:
		"A production-ready Next.js base template that composes cleanly with Forge addons.",
	experimental: false,
	hidden: false,
	id: "nextjs/base",
	keywords: ["base", "next", "starter", "template", "web"],
	kind: "template",
	name: "Base",
	summary: "Base Next.js template.",
} as const satisfies FirstPartyTemplateMetadata;

function buildContributions(
	config: ForgeConfig,
	instance: WebAppInstance,
	commandVersions: Readonly<Record<string, string>>,
) {
	const renderConfig = webAppRenderConfig(config, instance);
	const slug = config.slug ?? "my-app";
	const projectName = config.name ?? slug;

	const pm = resolvePackageManager(config);
	const vars = {
		PROJECT_NAME: projectName,
		SLUG: slug,
		...webRootMarkers(config, "nextjs"),
	};

	const ui = webUiPackage(config);
	const transpilePackages = ui === undefined ? [] : [ui];
	if (
		renderConfig.orm !== undefined &&
		standaloneBackendInPlay(config) === undefined
	)
		transpilePackages.push(`@${slug}/db`);

	if (renderConfig.rpc !== undefined)
		transpilePackages.push(`@${slug}/${config.rpc}`);

	if (instance.primary && renderConfig.authentication === "better-auth")
		transpilePackages.push(`@${slug}/auth`);

	const transpileNames = transpilePackages.sort().map((name) => `"${name}"`);
	const transpileInline = `[${transpileNames.join(", ")}]`;

	const nextConfig = interpolate(
		readTemplate("frameworks/nextjs/next.config.ts"),
		{
			TRANSPILE_PACKAGES:
				`  transpilePackages: ${transpileInline},`.length <= 80
					? transpileInline
					: `[\n${transpileNames.map((name) => `    ${name},`).join("\n")}\n  ]`,
		},
	);

	const webEnv = interpolate(
		readTemplate("frameworks/nextjs/env.ts"),
		nextServerEnvMarkers(config, instance),
	);

	const webPackageJson: Record<string, unknown> = {
		name: instance.packageName,
		version: "0.1.0",
		private: true,
		type: "module",
	};

	const webTsconfig: Record<string, unknown> = {
		extends: `@${slug}/tsconfig/nextjs.json`,
		compilerOptions: {
			paths: {
				"@/*": ["./*"],
				...webUiPaths(config),
			},
			plugins: [{ name: "next" }],
		},
		include: [
			"next-env.d.ts",
			"next.config.ts",
			"**/*.ts",
			"**/*.tsx",
			".next/types/**/*.ts",
		],
		exclude: ["node_modules"],
	};

	const appDeps = [
		...webUiDependencies(config),
		{ ...deps.next, type: "dependencies" as const },
		{ ...catalogRef("react", config), type: "dependencies" as const },
		{ ...catalogRef("reactDom", config), type: "dependencies" as const },
		{ ...deps.serverOnly, type: "dependencies" as const },
		{ ...deps.nextThemes, type: "dependencies" as const },
		{ ...deps.zod, type: "dependencies" as const },
		{ ...deps.t3OssEnvNextjs, type: "dependencies" as const },
		{
			name: `@${slug}/tsconfig`,
			version: "workspace:*",
			type: "devDependencies" as const,
		},
		{ ...typesNodeRef(commandVersions), type: "devDependencies" as const },
		{ ...deps.typesReact, type: "devDependencies" as const },
		{ ...deps.typesReactDom, type: "devDependencies" as const },
		{ ...deps.dotenvCli, type: "dependencies" as const },
		{ ...deps.typescript, type: "devDependencies" as const },
	];

	const rpc = rpcDescriptor(renderConfig);
	const providers = interpolate(
		readTemplate("frameworks/nextjs/app/providers.tsx"),
		{
			PROVIDER_IMPORTS:
				rpc !== undefined
					? `\nimport { ${rpc.client.component} } from "${rpc.client.module}";`
					: "",
			PROVIDER_CHILDREN:
				rpc !== undefined
					? `<${rpc.client.component}>{children}</${rpc.client.component}>`
					: "{children}",
		},
	);

	return [
		ensureAppModule(instance.key, instance.root, {
			framework: "nextjs",
			template: { id: "nextjs/base", version: 1 },
			slots: instance.primary
				? {
						...nextjsSlots,
						...(renderConfig.rpc === "orpc" &&
						(config.backend === undefined || config.backend === "self")
							? { orpc: "app/api/orpc/[[...rest]]/route.ts" }
							: {}),
					}
				: { layout: nextjsSlots.layout, page: nextjsSlots.page },
			...(instance.role === undefined ? {} : { role: instance.role }),
		}),

		surfaceText(
			ensuredModuleTarget(instance.key),
			"layout",
			interpolate(readTemplate("frameworks/nextjs/app/layout.tsx"), vars),
			{ priority: 0 },
		),
		surfaceText(
			ensuredModuleTarget(instance.key),
			"page",
			nextjsHomePage(config, instance),
			{ priority: 0, update: "starter" },
		),
		...homeScreenContributions(config, instance, nextjsFramework.sourceRoot),
		surfaceText(
			ensuredModuleTarget(instance.key),
			"frameworkConfig",
			nextConfig,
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
			build: pmRun(pm, "with-env", "next build"),
			dev: pmRun(
				pm,
				"with-env",
				instance.primary ? "next dev" : `next dev --port ${instance.port}`,
			),
			postinstall: installHook("typescript", pmRun(pm, "typegen")),
			pretypecheck: pmRun(pm, "with-env", "next typegen"),
			start: pmRun(
				pm,
				"with-env",
				instance.primary ? "next start" : `next start --port ${instance.port}`,
			),
			typecheck: "tsc --noEmit",
			typegen: pmRun(pm, "with-env", "next typegen"),
			"with-env": "dotenv -e ../../.env --",
		}),

		leafTextFile(ensuredModuleTarget(instance.key), "env.ts", webEnv),
		leafTextFile(
			ensuredModuleTarget(instance.key),
			"app/providers.tsx",
			providers,
		),
		leafTextFile(
			ensuredModuleTarget(instance.key),
			"app/icon.svg",
			readTemplate("frameworks/favicon.svg"),
			{ update: "starter" },
		),
		...selfHostedCorsContributions(config, instance),
		...(instance.primary &&
		(config.backend === undefined || config.backend === "self") &&
		hasSecondaryClients(config)
			? [
					leafTextFile(
						ensuredModuleTarget(instance.key),
						"proxy.ts",
						renderConfig.rpc === "orpc"
							? replaceAnchor(
									readTemplate("frameworks/nextjs/proxy.ts"),
									'"/api/trpc/:path*"',
									'"/api/orpc/:path*"',
								)
							: readTemplate("frameworks/nextjs/proxy.ts"),
					),
				]
			: []),
	];
}

export default nextjsBaseTemplate;
