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
import { authRecipes } from "../../auth/templates";
import { selfHostedCorsContributions } from "../../client-cors";
import { deps } from "../../deps";
import {
	hasSecondaryClients,
	nextServerEnvMarkers,
	standaloneBackendInPlay,
} from "../../origins";
import { installHook, pmRun } from "../../pm";
import { type Catalogued, catalogued } from "../../registry/types";
import { serverField, workosFields } from "../../required-env";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { rpcDescriptor } from "../../rpc";
import { stringContent, templates } from "../../template";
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
	webAppPlacements,
	webAppRenderConfig,
} from "../../web-apps";
import { homeScreenContributions, nextjsHomePage } from "../home-screen";
import { frameworkRecipes } from "../templates";

const nextjsSlots = {
	layout: "app/layout.tsx",
	page: "app/page.tsx",
	api: "app/api",
	trpc: "app/api/trpc/[trpc]/route.ts",
	auth: "app/api/auth/[...all]/route.ts",
};

export const nextjsFramework: Catalogued<FrameworkDefinition<"nextjs">> =
	catalogued(
		defineFramework({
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
		}),
		{
			description:
				"Forge's first-party Next.js host framework with managed app surfaces and slot-aware rendering.",
			keywords: ["app", "framework", "next", "react", "web"],
			summary: "Managed Next.js app host.",
		},
	);

const nextjsBaseTemplate: Catalogued<
	TemplateDefinition<ResolvedForgeConfig, "nextjs/base", "nextjs">
> = catalogued(
	defineTemplate({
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
			webAppPlacements(config).some(
				(instance) => instance.framework === "nextjs",
			),
		contribute: ({ commandVersions, config }) =>
			webAppInstances(config)
				.filter((instance) => instance.framework === "nextjs")
				.flatMap((instance) =>
					buildContributions(config, instance, commandVersions),
				),
	}),
	{
		description:
			"A production-ready Next.js base template that composes cleanly with Forge addons.",
		keywords: ["base", "next", "starter", "template", "web"],
		summary: "Base Next.js template.",
	},
);

function buildContributions(
	config: ResolvedForgeConfig,
	instance: WebAppInstance,
	commandVersions: Readonly<Record<string, string>>,
) {
	const renderConfig = webAppRenderConfig(config, instance);
	const slug = config.slug;
	const projectName = stringContent(config.name);

	const pm = config.pm;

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

	const nextConfig = templates.render(
		frameworkRecipes["nextjs/next.config.ts"],
		{
			LOGGING:
				config.authentication === "workos"
					? "  logging: { incomingRequests: { ignore: [/^\\/callback/] } },\n"
					: "",
			TRANSPILE_PACKAGES:
				`  transpilePackages: ${transpileInline},`.length <= 80
					? transpileInline
					: `[\n${transpileNames.map((name) => `    ${name},`).join("\n")}\n  ]`,
		},
	);

	const webEnv =
		config.authentication === "workos"
			? templates.render(authRecipes["workos/env.ts"], {
					CLIENT_ID: serverField(workosFields.clientId),
					COOKIE_PASSWORD: serverField(workosFields.password),
					REDIRECT_URI: serverField(workosFields.redirect),
				})
			: templates.render(
					frameworkRecipes["nextjs/env.ts"],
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
	const providers = templates.render(
		frameworkRecipes["nextjs/app/providers.tsx"],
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
			templates.render(frameworkRecipes["nextjs/app/layout.tsx"], {
				PROJECT_NAME: projectName,
				...webRootMarkers(config).nextjs,
			}),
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
			templates.render(frameworkRecipes["favicon.svg"], {}),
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
						templates.render(frameworkRecipes["nextjs/proxy.ts"], {
							RPC_ID: renderConfig.rpc === "orpc" ? "orpc" : "trpc",
						}),
					),
				]
			: []),
	];
}

export default nextjsBaseTemplate;
