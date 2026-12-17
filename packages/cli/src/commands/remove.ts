import { basename, join } from "node:path";
import { intro, log } from "@clack/prompts";
import type { InstallRecord } from "@ryuugg/core";
import {
	type AddonCatalogEntry,
	authChoice,
	authChoiceLabel,
	authEmailMethods,
	authMethods,
	configWithoutInstall,
	type ForgeConfig,
	findRemovalBlockers,
	hasAuthChoice,
	type LoadedDefinitionRegistry,
	loadDefinitionRegistry,
	primaryWebAppName,
	recordsUnstyledUi,
	removeWebAppConfig,
	resolveAuthMethods,
	webFrameworks,
} from "@ryuugg/generators";
import { Effect, FileSystem } from "effect";
import { fail, succeed } from "../outcome";
import { multiselect, select } from "../prompt";
import { runCliEffectValue } from "../runtime";
import { completionLine, completionNext } from "../utils/completion";
import { listAnd } from "../utils/list";
import { reportRetainedFiles } from "../utils/retained";
import { removedClientEnvMessage } from "../utils/web-apps";
import { runAuthChoiceChange } from "./auth-choice";
import { isInteractiveLifecycleSession } from "./interactive-resolution";
import {
	applyInstalledPlan,
	configuredPackageManager,
	generatedRemovalPaths,
	loadManagedProject,
} from "./lifecycle";
import { resolutionArguments } from "./resolution";
import { secondaryAppModules } from "./secondary-apps";

const findWorkerSecret = Effect.fn("findWorkerSecret")(function* (
	root: string,
) {
	const fs = yield* FileSystem.FileSystem;
	const pending = [""];
	while (pending.length > 0) {
		const directory = pending.pop();
		if (directory === undefined) break;

		const entries = yield* fs.readDirectoryEntries(join(root, directory));
		for (const { name, type } of entries) {
			if (name.toLowerCase().startsWith(".dev.vars"))
				return join(directory, name);

			if (type === "Directory" && name !== ".git" && name !== "node_modules")
				pending.push(join(directory, name));
		}
	}
});

function moduleLabel(
	moduleId: string,
	modules: ReadonlyArray<{
		readonly id: string;
		readonly packageName?: string;
		readonly root: string;
	}>,
) {
	const module = modules.find((entry) => entry.id === moduleId);
	if (!module) return moduleId;

	return module.packageName
		? `${module.packageName} (${module.root})`
		: module.root;
}

function removeTargets(
	record: InstallRecord,
	moduleIds: ReadonlyArray<string>,
): InstallRecord | undefined {
	const targets = record.targets.filter(
		(target) =>
			target.kind !== "module" || !moduleIds.includes(target.moduleId),
	);

	return targets.length > 0 ? { ...record, targets } : undefined;
}

function assertNoRemovalBlockers(
	addon: LoadedDefinitionRegistry["registry"]["addons"][number],
	config: ForgeConfig,
	installs: ReadonlyArray<InstallRecord>,
	project: Awaited<ReturnType<typeof loadManagedProject>>,
	loaded: LoadedDefinitionRegistry,
) {
	const blockers = findRemovalBlockers(
		addon.id,
		config,
		installs.map((entry) => entry.definitionId),
		project.modules.map((module) => module.template),
		loaded.registry,
	);

	const label = addon.category === "orm" ? "the ORM" : addon.name;
	const emailMethods = addon.id === "email" ? authEmailMethods(config) : [];
	if (emailMethods.length > 0) {
		const methods = listAnd.format(
			emailMethods.map((method) => authMethods.label(method)),
		);

		const commands = listAnd.format(
			emailMethods.map((method) => `forge remove ${method}`),
		);

		const keepsSignIn = resolveAuthMethods(config).some(
			(method) => !emailMethods.includes(method) && method !== "passkey",
		);

		const next = keepsSignIn
			? `Run ${commands} first.`
			: `Run forge add email-password, then ${commands}.`;

		fail(
			emailMethods.length === 1
				? `We can't remove email until you remove this sign-in method: ${methods}. ${next}`
				: `We can't remove email until you remove these sign-in methods: ${methods}. ${next}`,
		);
	}

	if (blockers.frameworks.length > 0)
		fail(
			`We can't remove ${label} because your ${listAnd.format(blockers.frameworks)} app needs it.`,
		);

	if (blockers.dependents.length > 0) {
		const names = listAnd.format(
			blockers.dependents.map((dependent) => dependent.name),
		);

		fail(`We can't remove ${label} until you remove ${names}.`);
	}
}

async function promptForInstalledAddonId(
	installs: ReadonlyArray<InstallRecord>,
	loaded: LoadedDefinitionRegistry,
) {
	const installedIds = new Set(installs.map((entry) => entry.definitionId));
	const installedAddons = loaded.catalog.filter(
		(entry): entry is AddonCatalogEntry =>
			entry.kind === "addon" &&
			entry.available &&
			entry.hidden === false &&
			installedIds.has(entry.id),
	);

	const [first] = installedAddons;
	if (first === undefined)
		fail("We couldn't find any installed addons to remove.");

	if (!isInteractiveLifecycleSession()) {
		const example =
			installedAddons.find(
				(entry) =>
					loaded.registry.addons.find((addon) => addon.id === entry.id)
						?.category !== "packageManager",
			) ?? first;

		fail(`Pass the addon you want to remove, like forge remove ${example.id}.`);
	}

	const selectedAddon = await select({
		message: "Which addon do you want to remove?",
		options: installedAddons.map((entry) => ({
			hint: entry.summary,
			label: entry.name,
			value: entry.id,
		})),
	});

	return String(selectedAddon);
}

function resolveAppRemoval(
	project: Awaited<ReturnType<typeof loadManagedProject>>,
	app: NonNullable<ForgeConfig["webApps"]>[number],
) {
	const modules = secondaryAppModules(project, app);
	const [module] = modules;
	if (module !== undefined)
		return modules.length === 1
			? { ids: [module.id], modules, roots: [module.root] }
			: undefined;

	const discoveredIds = new Set(project.modules.map((entry) => entry.id));
	const missingRecords = Object.entries(project.manifest.modules).flatMap(
		([id, record]) =>
			record.root === undefined || discoveredIds.has(id)
				? []
				: [{ id, root: record.root }],
	);

	const canonicalRecords = missingRecords.filter(
		(record) => record.root === `apps/${app.name}`,
	);

	const records =
		canonicalRecords.length > 0
			? canonicalRecords
			: missingRecords.filter((record) => basename(record.root) === app.name);

	if (records.length > 1) return undefined;

	return {
		ids: records.map((record) => record.id),
		modules: [],
		roots: records.map((record) => record.root),
	};
}

async function removeWebApp(
	project: Awaited<ReturnType<typeof loadManagedProject>>,
	requestedId: string,
	values: Record<string, string | boolean | string[] | undefined>,
) {
	const config: ForgeConfig = project.config;
	const apps = config.webApps ?? [];
	const primaryName = primaryWebAppName(config);
	const primary = project.modules.find(
		(module) =>
			module.root === `apps/${primaryName}` ||
			(module.type === "app" && module.role === "primary"),
	);

	if (
		requestedId === primaryName ||
		(requestedId === "primary" &&
			!apps.some((app) => app.name === requestedId)) ||
		requestedId === `apps/${primaryName}` ||
		(primary !== undefined && requestedId === primary.id)
	)
		fail("We can't remove the primary web app.");

	let selectedApp = apps.find((app) => {
		const modules = secondaryAppModules(project, app);
		return (
			requestedId === app.name ||
			requestedId === `apps/${app.name}` ||
			modules.some((module) => requestedId === module.id)
		);
	});

	if (
		selectedApp === undefined &&
		webFrameworks.ids.some((id) => id === requestedId)
	) {
		const matchingApps = apps.filter((app) => app.framework === requestedId);

		if (project.config.web === requestedId)
			fail(
				"We can't remove the primary web app. Pass a secondary app name instead.",
			);

		if (matchingApps.length === 1) selectedApp = matchingApps[0];
		else if (matchingApps.length > 1) {
			if (values.yes === true || !isInteractiveLifecycleSession())
				fail("Pass the name of the secondary web app you want to remove.");

			const result = await select({
				message: "Which web app do you want to remove?",
				options: matchingApps.map((app) => ({
					label: app.name,
					value: app.name,
				})),
			});

			selectedApp = matchingApps.find((app) => app.name === result);
		}
	}

	if (selectedApp === undefined) return false;

	const removal = resolveAppRemoval(project, selectedApp);
	if (removal === undefined)
		fail(`We can't identify one managed web app named "${selectedApp.name}".`);

	if (
		removal.modules.some(
			(module) => module.type === "app" && module.role === "primary",
		)
	)
		fail("We can't remove the primary web app.");

	const nextConfig = removeWebAppConfig(config, selectedApp.name);
	const options = {
		...resolutionArguments(values)[0],
		command: ["remove", selectedApp.name],
		...(selectedApp.client === true
			? {
					followUp: removedClientEnvMessage(
						config,
						nextConfig,
						selectedApp.name,
					),
				}
			: {}),
	};

	if (removal.ids.length === 0) {
		const applied = await applyInstalledPlan(
			project.projectRoot,
			nextConfig,
			project.manifest.installs,
			undefined,
			options,
			{
				modules: project.modules,
				records: project.manifest.modules,
				removedRoots: [],
			},
		);

		reportWebAppRemoval(selectedApp, config, nextConfig, applied, []);
		return true;
	}

	const removedModuleRoots = new Set(
		removal.modules.map((module) => module.root),
	);

	const removalRootRelocations = Object.fromEntries(
		removal.modules.flatMap((module) => {
			const previousRoot = project.manifest.modules[module.id]?.root;
			return previousRoot === undefined || previousRoot === module.root
				? []
				: [[previousRoot, module.root]];
		}),
	);

	const nextInstalls = project.manifest.installs
		.map((install) => removeTargets(install, removal.ids))
		.filter((install): install is InstallRecord => install !== undefined);

	const currentGeneratedPaths =
		removal.modules.length === 0
			? []
			: await generatedRemovalPaths(
					project.projectRoot,
					config,
					project.manifest.installs,
					project.modules,
					project.manifest.modules,
					removal.roots,
				);

	const relocations = Object.entries(removalRootRelocations);

	const generatedRemovals = currentGeneratedPaths.map((path) => {
		const relocation = relocations.find(
			([, currentRoot]) =>
				path === currentRoot || path.startsWith(`${currentRoot}/`),
		);

		return relocation === undefined
			? path
			: `${relocation[0]}${path.slice(relocation[1].length)}`;
	});

	const applied = await applyInstalledPlan(
		project.projectRoot,
		nextConfig,
		nextInstalls,
		undefined,
		options,
		{
			...(generatedRemovals.length === 0 ? {} : { generatedRemovals }),
			modules: project.modules.filter(
				(module) => !removedModuleRoots.has(module.root),
			),
			records: project.manifest.modules,
			...(Object.keys(removalRootRelocations).length === 0
				? {}
				: { removalRootRelocations }),
			removedRoots: removal.roots,
		},
	);

	reportWebAppRemoval(selectedApp, config, nextConfig, applied, removal.roots);
	return true;
}

function reportWebAppRemoval(
	app: NonNullable<ForgeConfig["webApps"]>[number],
	previousConfig: ForgeConfig,
	nextConfig: ForgeConfig,
	applied: {
		readonly dependenciesChanged: boolean;
		readonly retained: ReadonlyArray<string>;
	},
	removedRoots: ReadonlyArray<string>,
) {
	const { retained } = applied;
	const packageManager = configuredPackageManager(nextConfig);
	succeed(
		completionLine(
			`We removed the ${app.name} web app.`,
			applied,
			packageManager,
		),
		completionNext(applied, packageManager),
	);

	if (app.client === true)
		log.info(removedClientEnvMessage(previousConfig, nextConfig, app.name));

	reportRetainedFiles(retained);

	const retainedRoots = removedRoots.filter((root) =>
		retained.includes(`${root}/package.json`),
	);

	if (retainedRoots.length > 0)
		log.info(
			retainedRoots.length === 1
				? `${retainedRoots[0]} is still a workspace package, so delete the folder to finish the removal.`
				: `${listAnd.format(retainedRoots)} are still workspace packages, so delete those folders to finish the removal.`,
		);
}

function installedAddonNamed(
	project: Awaited<ReturnType<typeof loadManagedProject>>,
	loaded: LoadedDefinitionRegistry,
	name: string,
) {
	const config: ForgeConfig = project.config;
	if (!(config.webApps ?? []).some((app) => app.name === name))
		return undefined;

	if (
		project.manifest.installs.some((install) => install.definitionId === name)
	)
		return {
			kind: "addon",
			name:
				loaded.registry.addons.find((addon) => addon.id === name)?.name ?? name,
		};

	const choice = authChoice(name);
	return choice !== undefined && hasAuthChoice(config, choice)
		? {
				kind: choice.kind,
				name: authChoiceLabel(choice),
			}
		: undefined;
}

async function chooseWebAppOverAddon(
	project: Awaited<ReturnType<typeof loadManagedProject>>,
	loaded: LoadedDefinitionRegistry,
	name: string,
	values: Record<string, string | boolean | string[] | undefined>,
) {
	const addon = installedAddonNamed(project, loaded, name);
	if (
		addon === undefined ||
		values.yes === true ||
		!isInteractiveLifecycleSession()
	)
		return true;

	const label = `${addon.name} ${addon.kind === "method" ? "sign-in method" : addon.kind}`;
	const choice = await select({
		message: `Do you want to remove the ${name} web app or the ${label}?`,
		initialValue: "app",
		options: [
			{ label: `The ${name} web app`, value: "app" },
			{ label: `The ${label}`, value: "addon" },
		],
	});

	return choice === "app";
}

export async function runRemove(
	addonId: string | undefined,
	values: Record<string, string | boolean | string[] | undefined>,
) {
	if (addonId?.startsWith("@")) {
		if (values["accept-forge"] || values["keep-user"])
			fail(
				"Remove an imported addon without conflict resolution flags. Forge always protects edited files.",
			);

		const { runAddon } = await import("./import-addon");
		return runAddon({ action: "remove", name: addonId }, values);
	}

	const resolution = resolutionArguments(values);
	const project = await loadManagedProject(".", "remove");
	const loadedRegistry = loadDefinitionRegistry();
	if (
		addonId !== undefined &&
		(await chooseWebAppOverAddon(project, loadedRegistry, addonId, values)) &&
		(await removeWebApp(project, addonId, values))
	) {
		const installedAddon = installedAddonNamed(
			project,
			loadedRegistry,
			addonId,
		);

		if (
			installedAddon !== undefined &&
			(values.yes === true || !isInteractiveLifecycleSession())
		)
			log.info(
				installedAddon.kind === "addon"
					? `The ${installedAddon.name} addon is still installed. Run forge remove without a name to choose it.`
					: `The ${installedAddon.name} ${installedAddon.kind === "method" ? "sign-in method" : "plugin"} is still set up. Run forge remove ${addonId} again to remove it.`,
			);

		return;
	}

	const choice = addonId === undefined ? undefined : authChoice(addonId);
	const removableIds = new Set(
		project.manifest.installs.map((install) => install.definitionId),
	);

	if (
		choice !== undefined &&
		addonId !== undefined &&
		!removableIds.has(addonId) &&
		!removableIds.has(choice.id)
	) {
		await runAuthChoiceChange(project, choice, "remove", values);
		return;
	}

	const resolvedAddonId =
		addonId ??
		(await promptForInstalledAddonId(
			project.manifest.installs,
			loadedRegistry,
		));

	intro(`We're removing "${resolvedAddonId}"...`);
	const install = project.manifest.installs.find(
		(entry) => entry.definitionId === resolvedAddonId,
	);

	if (!install) fail(`We couldn't find "${resolvedAddonId}" in this project.`);

	const addon = loadedRegistry.registry.addons.find(
		(entry) => entry.id === resolvedAddonId,
	);

	if (addon === undefined)
		fail(`We couldn't find "${resolvedAddonId}" in this project.`);

	if (addon.category === "packageManager")
		fail("We can't remove your package manager setup.");

	if (addon.id === "cloudflare-api") {
		const secret = await runCliEffectValue(
			findWorkerSecret(project.projectRoot),
		);

		if (secret)
			fail(
				`Move ${secret} outside the project before removing cloudflare-api. Git would stop ignoring it.`,
			);
	}

	let nextInstalls = project.manifest.installs;
	if (
		install.targets.some((target) => target.kind === "project") ||
		recordsUnstyledUi(project.config, [install])
	)
		nextInstalls = nextInstalls.filter(
			(entry) => entry.definitionId !== resolvedAddonId,
		);
	else {
		const moduleTargets = install.targets
			.filter((target) => target.kind === "module")
			.map((target) => target.moduleId);

		let selectedModuleIds = moduleTargets;

		if (moduleTargets.length > 1 && !isInteractiveLifecycleSession())
			fail(
				`${addon.name} is in ${listAnd.format(moduleTargets.map((moduleId) => moduleLabel(moduleId, project.modules)))}, and there's no terminal to ask which to remove it from, so run forge remove ${resolvedAddonId} in a terminal.`,
			);

		if (moduleTargets.length > 1) {
			const result = await multiselect({
				message: `Where should we remove "${addon.name}" from?`,
				options: moduleTargets.map((moduleId) => ({
					label: moduleLabel(moduleId, project.modules),
					value: moduleId,
				})),
				required: true,
			});

			selectedModuleIds = result.map(String);
		}

		nextInstalls = nextInstalls
			.map((entry) =>
				entry.definitionId === resolvedAddonId
					? removeTargets(entry, selectedModuleIds)
					: entry,
			)
			.filter((entry): entry is InstallRecord => entry !== undefined);
	}

	const removedEverywhere = !nextInstalls.some(
		(entry) => entry.definitionId === resolvedAddonId,
	);

	const nextConfig = removedEverywhere
		? configWithoutInstall(project.config, resolvedAddonId)
		: project.config;

	const removesUi =
		resolvedAddonId === "tailwind" &&
		recordsUnstyledUi(nextConfig, nextInstalls);

	if (removesUi)
		nextInstalls = nextInstalls.filter((entry) => entry.definitionId !== "ui");

	if (removedEverywhere)
		assertNoRemovalBlockers(
			addon,
			nextConfig,
			nextInstalls,
			project,
			loadedRegistry,
		);

	const remainingTargets = new Set(
		nextInstalls
			.find((entry) => entry.definitionId === resolvedAddonId)
			?.targets.flatMap((target) =>
				target.kind === "module" ? [target.moduleId] : [],
			),
	);

	const removedLabels = install.targets.flatMap((target) =>
		target.kind === "module" && !remainingTargets.has(target.moduleId)
			? [moduleLabel(target.moduleId, project.modules)]
			: [],
	);

	const removed = removesUi
		? `We removed ${addon.name} and the UI package.`
		: removedEverywhere
			? `We removed ${addon.name}.`
			: `We removed ${addon.name} from ${listAnd.format(removedLabels)}.`;

	const applied = await applyInstalledPlan(
		project.projectRoot,
		nextConfig,
		nextInstalls,
		undefined,
		{ ...resolution[0], command: ["remove", resolvedAddonId] },
	);

	const packageManager = configuredPackageManager(nextConfig);
	succeed(
		completionLine(removed, applied, packageManager),
		completionNext(applied, packageManager),
	);

	reportRetainedFiles(applied.retained);
}
