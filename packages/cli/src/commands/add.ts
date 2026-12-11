import { resolve } from "node:path";
import { intro, isCancel, log, select, text } from "@clack/prompts";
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
	type ForgeConfig,
	hasUiPackage,
	installChange,
	type LoadedDefinitionRegistry,
	loadDefinitionRegistry,
	matchQuery,
	orms,
	type ResolvedForgeConfig,
	webAppNamesIssue,
	webFrameworks,
} from "@ryuugg/generators";
import { Effect, FileSystem, Result, Schema } from "effect";
import { runCliEffectValue } from "../runtime";
import {
	webAppNameIssue,
	webAppsIssueMessage,
	webAppsSchema,
} from "../steps/platforms/web-apps";
import { cancel } from "../utils/cancel";
import { completionLine } from "../utils/completion";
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
	const addons = visibleAddons(loaded);
	const query = await text({
		message: "Search for an addon (leave blank to browse).",
		placeholder: "tailwind, auth, trpc...",
	});

	if (isCancel(query)) cancel();

	const filtered = addons.filter(
		(entry) => entry.available && matchQuery(entry, String(query ?? "")),
	);

	if (filtered.length === 0) {
		log.error("We couldn't find an addon matching that search.");
		process.exit(1);
	}

	if (filtered.length === 1) {
		const matchedAddon = filtered[0];
		if (!matchedAddon) {
			log.error("We couldn't find an addon matching that search.");
			process.exit(1);
		}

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

	if (isCancel(selectedAddon)) cancel();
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

				log.error(`${addon.name} does not support ${frameworkName} yet.`);
				process.exit(1);
			}

			log.error(`We couldn't find a compatible target for "${addon.name}".`);
			process.exit(1);
		}

		if (targets.length === 1 || addon.targetMode === "single") {
			const target = targets[0];
			if (!target) {
				log.error(`We couldn't find a compatible target for "${addon.name}".`);
				process.exit(1);
			}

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
	if (config.web === undefined) {
		log.error("You need a primary web app before adding another web app.");
		process.exit(1);
	}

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
		if (values.yes === true || !isInteractiveLifecycleSession()) {
			log.error("Pass --name to name the web app you want to add.");
			process.exit(1);
		}

		const result = await text({
			message: "What is the name of this web app?",
			validate(value) {
				const decoded = decodeApps(value ?? "");
				if (Result.isFailure(decoded))
					return webAppsIssueMessage(decoded.failure);

				return webAppNameIssue(value ?? "", addonIds);
			},
		});

		if (isCancel(result)) cancel();
		name = result;
	}

	const decoded = decodeApps(name);
	if (Result.isFailure(decoded)) {
		log.error(webAppsIssueMessage(decoded.failure));
		process.exit(1);
	}

	const nameIssue = webAppNameIssue(name, addonIds);
	if (nameIssue !== undefined) {
		log.error(nameIssue);
		process.exit(1);
	}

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
	) {
		log.error(`We can't add "${name}" because ${root} already exists.`);
		process.exit(1);
	}

	const nextConfig = addWebAppConfig(config, draftApp(name));
	await applyInstalledPlan(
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

	log.success(`We added the ${name} web app.`);
	if (values.client === true) log.info(addedClientEnvMessage(nextConfig, name));
}

export async function runAdd(
	addonId: string | undefined,
	values: Record<string, string | boolean | string[] | undefined>,
) {
	if (addonId?.startsWith("@")) {
		log.error(THIRD_PARTY_REGISTRIES_MESSAGE);
		process.exit(1);
	}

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
	) {
		log.error(`"${requestedCatalogEntry.name}" isn't available yet.`);
		process.exit(1);
	}

	if (
		requestedCatalogEntry?.kind === "framework" &&
		(requestedCatalogEntry.category === "backend" ||
			requestedCatalogEntry.category === "mobile")
	) {
		log.error(
			requestedCatalogEntry.category === "backend"
				? "We can't add a backend framework to an existing project yet."
				: "We can't add a mobile framework to an existing project yet.",
		);

		process.exit(1);
	}

	if (resolvedAddonId === "email") {
		log.error("We can't add email to an existing project yet.");
		process.exit(1);
	}

	const addon = addonFromRegistry(loadedRegistry, resolvedAddonId);
	if (addon === undefined) {
		log.error(`We couldn't find the "${resolvedAddonId}" addon.`);
		process.exit(1);
	}

	if (addon.category === "packageManager") {
		log.error("We can't switch package managers yet.");
		process.exit(1);
	}

	if (addon.id === "better-auth" && !orms.normalize(project.config.orm)) {
		log.error("You need to add an ORM before you can use Better Auth.");
		process.exit(1);
	}

	if (addon.id === "ui" && !hasUiPackage(project.config)) {
		log.error(
			"You need a web app with Tailwind CSS before you can use the UI package.",
		);

		process.exit(1);
	}

	const change = installChange(
		addon.id,
		project.manifest.installs.map((entry) => entry.definitionId),
		loadedRegistry.registry.addons,
	);

	if (change._tag === "Blocked") {
		const conflict = requiredAddon(loadedRegistry, change.holderId);
		log.error(`This project already uses ${conflict.name}.`);
		process.exit(1);
	}

	const record = selectInstallRecord(project, addon, loadedRegistry);
	if (coversInstall(project.manifest.installs, record)) {
		log.info(`${addon.name} is already installed.`);
		return;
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

	const nextConfig = configWithInstall(project.config, addon.id);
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

	log.success(
		completionLine(
			`We added ${addon.name}.`,
			applied,
			configuredPackageManager(nextConfig),
		),
	);
}
