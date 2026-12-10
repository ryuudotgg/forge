import {
	type Contribution,
	defineFramework,
	defineTemplate,
	type EnsuredModuleTarget,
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
import type { WebFramework } from "../config";
import { deps } from "../deps";
import { viteServerEnvMarkers } from "../origins";
import {
	type CatalogText,
	type Catalogued,
	catalogued,
	type FrameworkCatalogText,
	type FrameworkCell,
} from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { rpcDescriptor, rpcProviderTemplate } from "../rpc";
import { interpolate, readTemplate } from "../template";
import { webRootMarkers, webUiDependencies, webUiPaths } from "../ui/web";
import { catalogRef, typesNodeRef } from "../versions";
import {
	type WebAppInstance,
	webAppInstances,
	webAppPlacements,
	webAppRenderConfig,
} from "../web-apps";
import { homeScreenContributions } from "./home-screen";

type PackageRef = ReturnType<typeof catalogRef>;

export interface ViteDependency {
	readonly ref: PackageRef;
	readonly type: "dependencies" | "devDependencies";
}

export type ViteSlots = Readonly<Record<string, string>> & {
	readonly layout: string;
	readonly page: string;
};

export interface ViteApp {
	readonly config: ResolvedForgeConfig;
	readonly renderConfig: ResolvedForgeConfig;
	readonly instance: WebAppInstance;
	readonly target: EnsuredModuleTarget;
	readonly vars: Readonly<Record<string, string>>;
	readonly read: (path: string) => string;
}

export interface ViteWebFrameworkSpec<Id extends WebFramework> {
	readonly id: Id;
	readonly name: string;
	readonly configFile: string;
	readonly buildOutputs: ReadonlyArray<string>;
	readonly ignoreDirs: ReadonlyArray<string>;
	readonly sourceRoot: string;
	readonly compilerOptions: Readonly<Record<string, unknown>>;
	readonly slots: ViteSlots;
	readonly orpcSlot?: string;
	readonly catalog: FrameworkCatalogText;
	readonly templateCatalog: CatalogText;
	readonly packageJson?: Readonly<Record<string, unknown>>;
	readonly tsconfig: {
		readonly compilerOptions?: Readonly<Record<string, unknown>>;
		readonly include: ReadonlyArray<string>;
		readonly exclude?: ReadonlyArray<string>;
	};
	readonly dependencies: ReadonlyArray<ViteDependency>;
	readonly surfaceMarkers: (app: ViteApp) => Readonly<Record<string, string>>;
	readonly scripts: (app: ViteApp) => Readonly<Record<string, string>>;
	readonly frameworkConfig: (app: ViteApp, template: string) => string;
	readonly files: (app: ViteApp) => ReadonlyArray<Contribution>;
}

export interface ViteWebFramework<Id extends WebFramework = WebFramework>
	extends FrameworkCell {
	readonly framework: Catalogued<FrameworkDefinition<Id>, FrameworkCatalogText>;
	readonly template: Catalogued<
		TemplateDefinition<ResolvedForgeConfig, `${Id}/base`, Id>
	>;
}

export function nodeServerFiles(app: ViteApp): ReadonlyArray<Contribution> {
	return [
		leafTextFile(app.target, ".env.production", `PORT=${app.instance.port}\n`),
		leafTextFile(app.target, "server.mjs", app.read("server.mjs")),
	];
}

export const nodeServerStartScript =
	"dotenv -e .env.production -e ../../.env -v NODE_ENV=production -- node server.mjs";

const tailwindPluginMarkers = {
	line: ["    __TAILWIND_PLUGIN__\n", "    tailwindcss(),\n"],
	inline: ["/* __TAILWIND_PLUGIN__ */ ", "tailwindcss(), "],
} as const;

export function tailwindMarkers(
	config: ResolvedForgeConfig,
	plugin: keyof typeof tailwindPluginMarkers,
): Readonly<Record<string, string>> {
	const useTailwind = config.style === "tailwind";
	const [marker, value] = tailwindPluginMarkers[plugin];
	return {
		"// __TAILWIND_IMPORT__\n": useTailwind
			? 'import tailwindcss from "@tailwindcss/vite";\n'
			: "",
		[marker]: useTailwind ? value : "",
	};
}

export function defineViteWebFramework<const Id extends WebFramework>(
	spec: ViteWebFrameworkSpec<Id>,
): ViteWebFramework<Id> {
	const templateId: `${Id}/base` = `${spec.id}/base`;

	const framework = catalogued<FrameworkDefinition<Id>, FrameworkCatalogText>(
		defineFramework({
			id: spec.id,
			configFile: spec.configFile,
			clientEnvPrefix: "VITE_",
			buildOutputs: spec.buildOutputs,
			ignoreDirs: spec.ignoreDirs,
			name: spec.name,
			sourceRoot: spec.sourceRoot,
			slots: [
				...Object.keys(spec.slots),
				...(spec.orpcSlot === undefined ? [] : ["orpc"]),
			],
			tsconfigPreset: {
				name: spec.id,
				content: {
					$schema: "https://json.schemastore.org/tsconfig",
					display: spec.name,
					extends: "./base.json",
					compilerOptions: spec.compilerOptions,
				},
			},
		}),
		spec.catalog,
	);

	const template = catalogued(
		defineTemplate<ResolvedForgeConfig, `${Id}/base`, Id>({
			id: templateId,
			framework: spec.id,
			name: "Base",
			version: 1,
			category: "web",
			dependencies: [
				{ id: "root", type: "addon" },
				{ id: "typescript", type: "addon" },
			],
			when: (config) =>
				webAppPlacements(config).some(
					(instance) => instance.framework === spec.id,
				),
			contribute: ({ commandVersions, config }) =>
				webAppInstances(config)
					.filter((instance) => instance.framework === spec.id)
					.flatMap((instance) =>
						contributions(spec, templateId, config, instance, commandVersions),
					),
		}),
		spec.templateCatalog,
	);

	return { framework, template };
}

function contributions<Id extends WebFramework>(
	spec: ViteWebFrameworkSpec<Id>,
	templateId: string,
	config: ResolvedForgeConfig,
	instance: WebAppInstance,
	commandVersions: Readonly<Record<string, string>>,
): ReadonlyArray<Contribution> {
	const renderConfig = webAppRenderConfig(config, instance);
	const target = ensuredModuleTarget(instance.key);
	const read = (path: string) => readTemplate(`frameworks/${spec.id}/${path}`);
	const vars = {
		PROJECT_NAME: config.name,
		SLUG: config.slug,
		...webRootMarkers(config, spec.id),
	};

	const app: ViteApp = { config, renderConfig, instance, target, vars, read };
	const surfaceMarkers = spec.surfaceMarkers(app);

	const rpc = rpcDescriptor(renderConfig);
	const providersPath = `${spec.sourceRoot}/providers.tsx`;
	const providersTemplate = read(providersPath);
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

	const primarySlots =
		spec.orpcSlot !== undefined && renderConfig.rpc === "orpc"
			? { ...spec.slots, orpc: spec.orpcSlot }
			: spec.slots;

	return [
		ensureAppModule(instance.key, instance.root, {
			framework: spec.id,
			template: { id: templateId, version: 1 },
			slots: instance.primary
				? primarySlots
				: { layout: spec.slots.layout, page: spec.slots.page },
			...(instance.role === undefined ? {} : { role: instance.role }),
		}),
		surfaceText(
			target,
			"layout",
			interpolate(read(spec.slots.layout), surfaceMarkers),
			{
				priority: 0,
			},
		),
		surfaceText(
			target,
			"page",
			interpolate(read(spec.slots.page), surfaceMarkers),
			{
				priority: 0,
			},
		),
		...homeScreenContributions(config, instance, spec.sourceRoot),
		surfaceText(
			target,
			"frameworkConfig",
			spec.frameworkConfig(app, read(spec.configFile)),
		),
		surfaceJson(target, "tsconfig", {
			extends: `@${config.slug}/tsconfig/${spec.id}.json`,
			compilerOptions: {
				paths: {
					"@/*": [`./${spec.sourceRoot}/*`],
					...webUiPaths(config),
				},
				...spec.tsconfig.compilerOptions,
			},
			include: spec.tsconfig.include,
			...(spec.tsconfig.exclude === undefined
				? {}
				: { exclude: spec.tsconfig.exclude }),
		}),
		surfaceJson(target, "packageJson", {
			name: instance.packageName,
			version: "0.1.0",
			private: true,
			type: "module",
			...spec.packageJson,
		}),
		surfaceDependencies(target, "packageJson", [
			...webUiDependencies(config),
			{ ...catalogRef("react", config), type: "dependencies" },
			{ ...catalogRef("reactDom", config), type: "dependencies" },
			{ ...deps.nextThemes, type: "dependencies" },
			{ ...deps.t3OssEnvCore, type: "dependencies" },
			{ ...deps.zod, type: "dependencies" },
			{
				name: `@${config.slug}/tsconfig`,
				version: "workspace:*",
				type: "devDependencies",
			},
			{ ...deps.vite, type: "devDependencies" },
			{ ...typesNodeRef(commandVersions), type: "devDependencies" },
			{ ...deps.typesReact, type: "devDependencies" },
			{ ...deps.typesReactDom, type: "devDependencies" },
			{ ...deps.typescript, type: "devDependencies" },
			...spec.dependencies.map((dependency) => ({
				...dependency.ref,
				type: dependency.type,
			})),
		]),
		surfaceScripts(target, "packageJson", spec.scripts(app)),
		leafTextFile(
			target,
			"env.ts",
			interpolate(read("env.ts"), viteServerEnvMarkers(config, instance)),
		),
		leafTextFile(target, providersPath, providers),
		leafTextFile(
			target,
			"public/favicon.svg",
			readTemplate("frameworks/favicon.svg"),
			{ update: "starter" },
		),
		...spec.files(app),
	];
}
