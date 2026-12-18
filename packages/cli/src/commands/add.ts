import { resolve } from "node:path";
import { intro, log } from "@clack/prompts";
import {
	type AddonDefinition,
	addonDeclaresFramework,
	type InstallRecord,
	isAddonCompatibleWithModule,
	THIRD_PARTY_REGISTRIES_MESSAGE,
} from "@ryuugg/core";
import {
	type AddonCatalogEntry,
	AddonNotFoundError,
	addWebAppConfig,
	authChoice,
	configWithInstall,
	dockerApiFiles,
	type ForgeConfig,
	flyApiFiles,
	githubDeployFiles,
	hasUiPackage,
	installChange,
	type LoadedDefinitionRegistry,
	loadDefinitionRegistry,
	localServicesFiles,
	matchQuery,
	optionalAddonIssue,
	optionalAddons,
	orms,
	type ResolvedForgeConfig,
	railwayApiFiles,
	webAppNamesIssue,
	webAppsIssueMessage,
	webAppsSchema,
	webFrameworks,
} from "@ryuugg/generators";
import { Effect, FileSystem, Result, Schema } from "effect";
import { fail, remark, succeed } from "../outcome";
import { select, text } from "../prompt";
import { runCliEffectValue } from "../runtime";
import { webAppNameIssue } from "../steps/platforms/web-apps";
import { completionLine, completionNext } from "../utils/completion";
import { resumesCommand } from "../utils/interrupted";
import { addedClientEnvMessage } from "../utils/web-apps";
import { runAuthChoiceChange } from "./auth-choice";
import { isInteractiveLifecycleSession } from "./interactive-resolution";
import {
	applyInstalledPlan,
	configuredPackageManager,
	loadManagedProject,
} from "./lifecycle";
import { resolutionArguments } from "./resolution";
import { runSwitch } from "./switch";

const reservedAppFiles = new Map([
	[
		"cloudflare-api",
		{ framework: "hono", files: ["wrangler.json", "wrangler.toml"] },
	],
	["expo-eas", { framework: "expo", files: ["eas.json"] }],
]);

const reservedRootFiles = new Map<string, ReadonlyArray<string>>([
	["docker-api", dockerApiFiles],
	["fly-api", flyApiFiles],
	["github-deploy", githubDeployFiles],
	["local-services", localServicesFiles],
	["railway-api", railwayApiFiles],
]);

function targetKey(target: InstallRecord["targets"][number]) {
	return target.kind === "project" ? "project" : `module:${target.moduleId}`;
}

function coversInstall(
	installs: ReadonlyArray<InstallRecord>,
	record: InstallRecord,
) {
	const installed = installs.find(
		(entry) => entry.definitionId === record.definitionId,
	);

	if (installed === undefined) return false;

	const installedKeys = new Set(installed.targets.map(targetKey));
	return record.targets.every((target) => installedKeys.has(targetKey(target)));
}

function mergeInstallRecord(
	existing: ReadonlyArray<InstallRecord>,
	record: InstallRecord,
	targetMode: "single" | "multiple",
) {
	if (targetMode === "single")
		return [
			...existing.filter((entry) => entry.definitionId !== record.definitionId),
			record,
		];

	const records = new Map(
		existing.map((entry) => [entry.definitionId, entry.targets]),
	);

	const current = records.get(record.definitionId) ?? [];
	const next = [...current];
	for (const target of record.targets) {
		const key = targetKey(target);
		if (next.some((entry) => targetKey(entry) === key)) continue;
		next.push(target);
	}

	records.set(record.definitionId, next);
	return [...records.entries()].map(([definitionId, targets]) => ({
		definitionId,
		targets,
	}));
}

function visibleAddons(loaded: LoadedDefinitionRegistry) {
	return loaded.catalog.filter(
		(entry): entry is AddonCatalogEntry =>
			entry.kind === "addon" && entry.available && entry.hidden === false,
	);
}

async function promptForAddonId(loaded: LoadedDefinitionRegistry) {
	if (!isInteractiveLifecycleSession())
		fail("Pass the addon you want to add, like forge add tailwind.");

	const addons = visibleAddons(loaded);
	const query = await text({
		message: "Search for an addon (leave blank to browse).",
		placeholder: "tailwind, auth, trpc...",
	});

	const filtered = addons.filter(
		(entry) => entry.available && matchQuery(entry, String(query ?? "")),
	);

	if (filtered.length === 0)
		fail("We couldn't find an addon matching that search.");

	if (filtered.length === 1) {
		const matchedAddon = filtered[0];
		if (!matchedAddon) fail("We couldn't find an addon matching that search.");
		return matchedAddon.id;
	}

	const selectedAddon = await select({
		message: "Which addon do you want to add?",
		options: filtered.map((entry) => ({
			hint: entry.summary,
			label: entry.name,
			value: entry.id,
		})),
	});

	return String(selectedAddon);
}

function addonFromRegistry(loaded: LoadedDefinitionRegistry, id: string) {
	return loaded.registry.addons.find((entry) => entry.id === id);
}

function requiredAddon(loaded: LoadedDefinitionRegistry, id: string) {
	const addon = addonFromRegistry(loaded, id);
	if (addon === undefined) throw new AddonNotFoundError({ addonId: id });
	return addon;
}

function buildProjectInstallRecord(
	addon: AddonDefinition<ResolvedForgeConfig>,
): InstallRecord {
	return { definitionId: addon.id, targets: [{ kind: "project" }] };
}

function selectInstallRecord(
	project: Awaited<ReturnType<typeof loadManagedProject>>,
	addon: AddonDefinition<ResolvedForgeConfig>,
	loaded: LoadedDefinitionRegistry,
): InstallRecord {
	const registry = loaded.registry;
	const hasAdapters = registry.adapters.some(
		(adapter) => adapter.addon === addon.id,
	);

	let record: InstallRecord;
	if (addon.compatibility === undefined && !hasAdapters)
		record = buildProjectInstallRecord(addon);
	else {
		const config = registry.resolveConfig(project.config satisfies ForgeConfig);
		const targets = project.modules.filter(
			(module) =>
				(addon.target?.(config, module) ?? true) &&
				isAddonCompatibleWithModule(
					addon,
					module,
					registry.frameworks,
					registry.adapters,
				),
		);

		if (targets.length === 0) {
			const unsupportedApp = hasAdapters
				? project.modules.find(
						(module) =>
							module.type === "app" &&
							!addonDeclaresFramework(addon, module.framework) &&
							!registry.adapters.some(
								(adapter) =>
									adapter.addon === addon.id &&
									adapter.framework === module.framework,
							),
					)
				: undefined;

			const unsupportedFramework =
				unsupportedApp?.type === "app"
					? registry.frameworks.find(
							(framework) => framework.id === unsupportedApp.framework,
						)
					: undefined;

			if (unsupportedApp?.type === "app") {
				const frameworkName =
					unsupportedFramework?.name ??
					unsupportedApp.framework
						.split("-")
						.map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
						.join(" ");

				fail(`${addon.name} does not support ${frameworkName} yet.`);
			}

			fail(`We couldn't find a compatible target for "${addon.name}".`);
		}

		if (targets.length === 1 || addon.targetMode === "single") {
			const target = targets[0];
			if (!target)
				fail(`We couldn't find a compatible target for "${addon.name}".`);

			record = {
				definitionId: addon.id,
				targets: [{ kind: "module", moduleId: target.id }],
			};
		} else
			record = {
				definitionId: addon.id,
				targets: targets.map((target): InstallRecord["targets"][number] => ({
					kind: "module",
					moduleId: target.id,
				})),
			};
	}

	return record;
}

async function addWebApp(
	project: Awaited<ReturnType<typeof loadManagedProject>>,
	framework: NonNullable<ForgeConfig["web"]>,
	values: Record<string, string | boolean | string[] | undefined>,
) {
	const config: ForgeConfig = project.config;
	if (config.web === undefined)
		fail("You need a primary web app before adding another web app.");

	const addonIds = loadDefinitionRegistry().registry.addons.map(
		(addon) => addon.id,
	);

	const existingApps = config.webApps ?? [];
	const draftApp = (name: string) => ({
		name,
		framework,
		...(values.client === true ? { client: true } : {}),
	});

	const decodeApps = (name: string) =>
		Schema.decodeResult(
			webAppsSchema.check(
				Schema.makeFilter((webApps) =>
					webAppNamesIssue({ ...config, webApps }),
				),
			),
		)([...existingApps, draftApp(name)]);

	let name = typeof values.name === "string" ? values.name : undefined;
	if (name === undefined) {
		if (values.yes === true || !isInteractiveLifecycleSession())
			fail("Pass --name to name the web app you want to add.");

		const result = await text({
			message: "What is the name of this web app?",
			validate(value) {
				const decoded = decodeApps(value ?? "");
				if (Result.isFailure(decoded))
					return webAppsIssueMessage(decoded.failure);

				return webAppNameIssue(value ?? "", addonIds);
			},
		});

		name = result;
	}

	const decoded = decodeApps(name);
	if (Result.isFailure(decoded)) fail(webAppsIssueMessage(decoded.failure));

	const nameIssue = webAppNameIssue(name, addonIds);
	if (nameIssue !== undefined) fail(nameIssue);

	const root = `apps/${name}`;
	const exists = await runCliEffectValue(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			return yield* fs.exists(resolve(project.projectRoot, root));
		}),
	);

	const command = [
		"add",
		framework,
		"--name",
		name,
		...(values.client === true ? ["--client"] : []),
	];

	if (
		!resumesCommand(project, command, resolutionArguments(values)[0]) &&
		(exists || project.modules.some((module) => module.root === root))
	)
		fail(`We can't add "${name}" because ${root} already exists.`);

	const nextConfig = addWebAppConfig(config, draftApp(name));
	const applied = await applyInstalledPlan(
		project.projectRoot,
		nextConfig,
		project.manifest.installs,
		undefined,
		{
			...resolutionArguments(values)[0],
			command,
			...(values.client === true
				? { followUp: addedClientEnvMessage(nextConfig, name) }
				: {}),
		},
		{
			additions: [{ framework, root }],
			modules: project.modules,
			records: project.manifest.modules,
		},
	);

	const packageManager = configuredPackageManager(nextConfig);
	succeed(
		completionLine(`We added the ${name} web app.`, applied, packageManager),
		completionNext(applied, packageManager),
	);

	if (values.client === true) log.info(addedClientEnvMessage(nextConfig, name));
}

function existingNextProxy(root: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		for (const directory of ["", "src/"]) {
			const path = resolve(root, directory);
			if (!(yield* fs.exists(path))) continue;

			const entries = yield* fs.readDirectory(path);
			const file = entries.find((name) =>
				/^(proxy|middleware)\.[jt]sx?$/.test(name),
			);

			if (file) return directory + file;
		}
	});
}

export async function runAdd(
	addonId: string | undefined,
	values: Record<string, string | boolean | string[] | undefined>,
) {
	if (typeof values.from === "string") {
		const { runAddon } = await import("./import-addon");
		return runAddon(
			{
				action: "add",
				from: values.from,
				replace: values.replace === true,
				...(typeof values.sha256 === "string" ? { sha256: values.sha256 } : {}),
			},
			values,
		);
	}

	if (addonId?.startsWith("@")) fail(THIRD_PARTY_REGISTRIES_MESSAGE);

	const resolution = resolutionArguments(values);
	const project = await loadManagedProject(".", "add");
	const webFramework = webFrameworks.ids.find((id) => id === addonId);
	if (webFramework !== undefined) {
		await addWebApp(project, webFramework, values);
		return;
	}

	const loadedRegistry = loadDefinitionRegistry();
	const choice = addonId === undefined ? undefined : authChoice(addonId);
	const knownIds = new Set([
		...loadedRegistry.registry.addons.map((addon) => addon.id),
		...loadedRegistry.catalog.map((entry) => entry.id),
	]);

	if (
		choice !== undefined &&
		addonId !== undefined &&
		!knownIds.has(addonId) &&
		!knownIds.has(choice.id)
	) {
		await runAuthChoiceChange(project, choice, "add", values);
		return;
	}

	const resolvedAddonId = addonId ?? (await promptForAddonId(loadedRegistry));
	intro(`We're adding "${resolvedAddonId}"...`);

	const requestedCatalogEntry = loadedRegistry.catalog.find(
		(entry) => entry.id === resolvedAddonId,
	);

	if (
		requestedCatalogEntry?.kind === "addon" &&
		!requestedCatalogEntry.available
	)
		fail(`"${requestedCatalogEntry.name}" isn't available yet.`);

	if (
		requestedCatalogEntry?.kind === "framework" &&
		(requestedCatalogEntry.category === "backend" ||
			requestedCatalogEntry.category === "mobile")
	)
		fail(
			requestedCatalogEntry.category === "backend"
				? "We can't add a backend framework to an existing project yet."
				: "We can't add a mobile framework to an existing project yet.",
		);

	if (resolvedAddonId === "email")
		fail("We can't add email to an existing project yet.");

	const addon = addonFromRegistry(loadedRegistry, resolvedAddonId);
	if (addon === undefined)
		fail(`We couldn't find the "${resolvedAddonId}" addon.`);

	if (addon.category === "packageManager")
		fail("We can't switch package managers yet.");

	if (addon.id === "better-auth" && !orms.normalize(project.config.orm))
		fail("You need to add an ORM before you can use Better Auth.");

	if (addon.id === "ui" && !hasUiPackage(project.config))
		fail(
			"You need a web app with Tailwind CSS before you can use the UI package.",
		);

	const installedIds = project.manifest.installs.map(
		(entry) => entry.definitionId,
	);

	const change = installChange(
		addon.id,
		installedIds,
		loadedRegistry.registry.addons,
	);

	if (change._tag === "Blocked") {
		const conflict = requiredAddon(loadedRegistry, change.holderId);
		fail(`This project already uses ${conflict.name}.`);
	}

	const nextConfig = configWithInstall(project.config, addon.id);
	const optional = optionalAddons.normalize(addon.id);
	if (optional !== undefined && !installedIds.includes(optional)) {
		const issue = optionalAddonIssue(optional, nextConfig);
		if (issue !== undefined) fail(issue);
	}

	const record = selectInstallRecord(project, addon, loadedRegistry);
	if (coversInstall(project.manifest.installs, record)) {
		remark(`${addon.name} is already installed.`);
		return;
	}

	const appFiles = reservedAppFiles.get(addon.id);
	const reservedFiles = appFiles
		? project.modules.flatMap((module) =>
				module.type === "app" && module.framework === appFiles.framework
					? appFiles.files.map((file) => `${module.root}/${file}`)
					: [],
			)
		: reservedRootFiles.get(addon.id);

	if (
		reservedFiles !== undefined &&
		!resumesCommand(project, ["add", resolvedAddonId], resolution[0])
	) {
		const collision = await runCliEffectValue(
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem;
				for (const file of reservedFiles) {
					const entry = yield* fs
						.lstat(resolve(project.projectRoot, file))
						.pipe(
							Effect.catchTag("PlatformError", (error) =>
								error.reason._tag === "NotFound"
									? Effect.undefined
									: Effect.fail(error),
							),
						);

					if (entry !== undefined) return file;
				}
			}),
		);

		if (collision)
			fail(`We can't add ${addon.id} because ${collision} already exists.`);
	}

	if (
		addon.id === "workos" &&
		!resumesCommand(project, ["add", resolvedAddonId], resolution[0])
	) {
		const app = project.modules.find(
			(module) => module.type === "app" && module.framework === "nextjs",
		);

		if (app) {
			const existing = await runCliEffectValue(
				existingNextProxy(resolve(project.projectRoot, app.root)),
			);

			if (existing)
				fail(
					`WorkOS needs its own Next.js proxy. Your app already has ${existing}.`,
				);
		}
	}

	if (change._tag === "Switch") {
		const holder = requiredAddon(loadedRegistry, change.holderId);

		await runSwitch(project, {
			addon,
			holder,
			installs: mergeInstallRecord(
				project.manifest.installs.filter(
					(entry) => entry.definitionId !== holder.id,
				),
				record,
				addon.targetMode,
			),
			command: ["add", resolvedAddonId],
			noInstall: values["no-install"] === true,
			resolution,
		});

		return;
	}

	const nextInstalls = mergeInstallRecord(
		project.manifest.installs,
		record,
		addon.targetMode,
	);

	const applied = await applyInstalledPlan(
		project.projectRoot,
		nextConfig,
		nextInstalls,
		undefined,
		{ ...resolution[0], command: ["add", resolvedAddonId] },
	);

	const packageManager = configuredPackageManager(nextConfig);
	succeed(
		completionLine(`We added ${addon.name}.`, applied, packageManager),
		completionNext(applied, packageManager),
	);
}
