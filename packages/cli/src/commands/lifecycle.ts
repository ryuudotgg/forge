import { basename, resolve } from "node:path";
import { log } from "@clack/prompts";
import {
	Apply,
	ApplyError,
	type ApplyOptions,
	type ApplyPlan,
	type ApplyResult,
	ConfigStore,
	type DeclinedChange,
	type DiscoveredModule,
	formatApplyError,
	type InstalledPlanningSeed,
	type InstallRecord,
	isPackageManager,
	LONG_RUNNING_TIMEOUT_MS,
	type Manifest,
	type PackageManager,
	Planner,
	packageManagerCommand,
	readPersistedCommandVersions,
	runtimeCommand,
	type StarterRelease,
	State,
	StateError,
	Subprocess,
} from "@ryuugg/core";
import {
	backends,
	type ForgeConfig,
	importRegistryPackage,
	loadDefinitionRegistry,
	probeWorkspaceCommandVersions,
	projectRuntimes,
	RegistryLoadError,
} from "@ryuugg/generators";
import { Effect, Exit, FileSystem, Result, Schema } from "effect";
import {
	webAppConfigShapeIssue,
	withFrameworkPlatforms,
} from "../config/schema";
import {
	type CliServices,
	failureFromCause,
	runCliEffect,
	runCliEffectValue,
} from "../runtime";
import { listAnd } from "../utils/list";
import { refusalMessage } from "../utils/refusal";
import {
	canResolveInteractively,
	isInteractiveLifecycleSession,
	promptForConflictResolutions,
} from "./interactive-resolution";
import { pendingWebAppRenameIssue } from "./web-app-renames";

const ProjectPackageJsonSchema = Schema.fromJsonString(
	Schema.Struct({
		devDependencies: Schema.optional(
			Schema.Record(Schema.String, Schema.Unknown),
		),
	}),
);

const DependencySectionsSchema = Schema.fromJsonString(
	Schema.Struct({
		dependencies: Schema.optional(Schema.Unknown),
		devDependencies: Schema.optional(Schema.Unknown),
		optionalDependencies: Schema.optional(Schema.Unknown),
		peerDependencies: Schema.optional(Schema.Unknown),
	}),
);

function dependencySnapshot(projectRoot: string, paths: ReadonlyArray<string>) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		return yield* Effect.forEach(paths, (path) =>
			fs.readFileString(resolve(projectRoot, path)).pipe(
				Effect.map((raw) => {
					const sections = Schema.decodeUnknownResult(DependencySectionsSchema)(
						raw,
					);

					return Result.isSuccess(sections)
						? JSON.stringify([
								sections.success.dependencies,
								sections.success.devDependencies,
								sections.success.optionalDependencies,
								sections.success.peerDependencies,
							])
						: raw;
				}),
				Effect.orElseSucceed(() => undefined),
			),
		);
	});
}

function readWorkspaceCommandVersions(
	projectRoot: string,
	config: ForgeConfig,
) {
	return Effect.gen(function* () {
		const runtimeCommandName = runtimeCommand(config.runtime ?? "Node.js");
		const packageManagerCommandName = packageManagerCommand(
			config.packageManager ?? "pnpm",
		);

		const persisted = yield* readPersistedCommandVersions(
			projectRoot,
			runtimeCommandName,
			packageManagerCommandName,
		);

		return yield* probeWorkspaceCommandVersions(config, persisted);
	});
}

function refuseUnknownLockfile(projectRoot: string) {
	return State.readLockfile(projectRoot).pipe(
		Effect.asVoid,
		Effect.catchTag("StateError", (error) =>
			error.reason === "schema-version-unknown"
				? Effect.fail(error)
				: Effect.void,
		),
	);
}

function lifecycleUnavailableMessage() {
	return "We couldn't find a Forge project here. The .forge directory is missing or incomplete.";
}

async function runLifecycleEffect<A, E extends { readonly message: string }>(
	effect: Effect.Effect<A, E, CliServices>,
	failureMessage: string,
): Promise<A> {
	const exit = await runCliEffect(effect);
	if (Exit.isSuccess(exit)) return exit.value;
	return reportLifecycleFailure(failureFromCause(exit.cause), failureMessage);
}

function reportLifecycleFailure(
	failure: { readonly message: string },
	failureMessage: string,
): never {
	const refusal = refusalMessage(failure);
	if (refusal !== undefined) {
		log.error(refusal);
		process.exit(1);
	}

	if (
		failure instanceof StateError &&
		(failure.reason === "schema-version-unknown" ||
			failure.reason === "cli-version-older" ||
			failure.reason === "lockfile-missing")
	) {
		log.error(failure.message);
		process.exit(1);
	}

	const detail =
		failure instanceof ApplyError ? formatApplyError(failure) : failure.message;

	log.error(
		`${failureMessage} ${detail.endsWith(".") ? detail.slice(0, -1) : detail}.`,
	);

	process.exit(1);
}

function shellPath(path: string): string {
	return /^[\w./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`;
}

function declinedLine(change: DeclinedChange): string {
	const counts = `${change.path}: ${change.added} ${change.added === 1 ? "line" : "lines"} added and ${change.removed} removed.`;
	return change.diffPath === undefined
		? `${counts} We couldn't save the full diff.`
		: `${counts} Run "cat ${shellPath(change.diffPath)}" to see them.`;
}

function releasedLine(release: StarterRelease): string {
	const files = `Forge will leave ${listAnd.format(release.paths)} alone from now on`;
	if (release.heldBy.length === release.paths.length)
		return `${files}, since ${release.paths.length === 1 ? "it has" : "they have"} your changes.`;

	return `${files}, since they work together and ${listAnd.format(release.heldBy)} ${release.heldBy.length === 1 ? "has" : "have"} your changes.`;
}

function reportApplied(result: ApplyResult): ApplyResult {
	for (const release of result.released) log.info(releasedLine(release));

	if (result.declined.length === 0) return result;

	const count = result.declined.length;
	log.warn(
		`We kept your version of ${count} ${count === 1 ? "file" : "files"} and skipped Forge's changes to ${count === 1 ? "it" : "them"}:\n${result.declined.map(declinedLine).join("\n")}`,
	);

	return result;
}

export async function applyLifecyclePlan(
	projectRoot: string,
	plan: ApplyPlan,
	options: ApplyOptions,
): Promise<ApplyResult> {
	const apply = (applyOptions: ApplyOptions) =>
		Apply.applyPlan(projectRoot, plan, applyOptions);

	const exit = await runCliEffect(apply(options));
	if (Exit.isSuccess(exit)) return reportApplied(exit.value);

	const failure = failureFromCause(exit.cause);
	if (
		failure instanceof ApplyError &&
		isInteractiveLifecycleSession() &&
		canResolveInteractively(failure, options)
	) {
		const resolution = await promptForConflictResolutions(failure);
		const retry = await runCliEffect(
			apply({ ...options, ...resolution.options }),
		);

		if (Exit.isSuccess(retry)) {
			log.success(resolution.summary);
			return reportApplied(retry.value);
		}

		return reportLifecycleFailure(
			failureFromCause(retry.cause),
			"We couldn't apply this change.",
		);
	}

	return reportLifecycleFailure(failure, "We couldn't apply this change.");
}

export interface ManagedProject {
	readonly config: Manifest["config"];
	readonly manifest: Manifest;
	readonly modules: ReadonlyArray<DiscoveredModule>;
	readonly projectRoot: string;
}

export function configuredPackageManager(
	config: Manifest["config"],
): PackageManager {
	return isPackageManager(config.packageManager)
		? config.packageManager
		: "pnpm";
}

export async function loadManagedProject(
	projectRoot: string,
	_command: string,
): Promise<ManagedProject> {
	const absoluteProjectRoot = resolve(projectRoot);
	const manifest = await runLifecycleEffect(
		State.readLockfile(absoluteProjectRoot).pipe(
			Effect.andThen(State.readManifest(absoluteProjectRoot)),
			Effect.tap((manifest) =>
				State.refuseOlderCli(absoluteProjectRoot, manifest),
			),
			Effect.catchTag("StateError", (error) =>
				error.reason === "manifest-missing" ? Effect.void : Effect.fail(error),
			),
		),
		"We couldn't read this project's Forge metadata.",
	);

	if (manifest === undefined) {
		log.error(lifecycleUnavailableMessage());
		process.exit(1);
	}

	const shapeIssue = webAppConfigShapeIssue(manifest.config);
	if (shapeIssue !== undefined) {
		log.error(shapeIssue);
		process.exit(1);
	}

	const modules = await runLifecycleEffect(
		ConfigStore.discover(absoluteProjectRoot),
		"We couldn't read this project's modules.",
	);

	if (Object.keys(manifest.config).length === 0) {
		log.error(lifecycleUnavailableMessage());
		process.exit(1);
	}

	const backend = backends.normalize(manifest.config.backend);
	const config = withFrameworkPlatforms(
		withOfferedRuntime(
			backend === undefined ? manifest.config : { ...manifest.config, backend },
		),
	);

	const normalizedManifest = { ...manifest, config };
	const project = {
		config,
		manifest: normalizedManifest,
		modules,
		projectRoot: absoluteProjectRoot,
	};

	return project;
}

function announcedRuntime(config: Manifest["config"]) {
	const runtime = projectRuntimes.normalize(config.runtime);
	return runtime === undefined || projectRuntimes.available(runtime)
		? undefined
		: runtime;
}

function withOfferedRuntime(config: Manifest["config"]): Manifest["config"] {
	return announcedRuntime(config) === undefined
		? config
		: { ...config, runtime: "Node.js" };
}

function refusePendingWebAppRenames(project: ManagedProject): void {
	const issue = pendingWebAppRenameIssue(
		project.config,
		project.modules,
		project.manifest.modules,
	);

	if (issue === undefined) return;

	log.error(issue);
	process.exit(1);
}

export async function hasProjectDevDependency(
	projectRoot: string,
	packageId: string,
) {
	return runLifecycleEffect(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const raw = yield* fs.readFileString(`${projectRoot}/package.json`);
			const packageJson = yield* Schema.decodeEffect(ProjectPackageJsonSchema)(
				raw,
			);

			return (
				packageJson.devDependencies !== undefined &&
				Object.hasOwn(packageJson.devDependencies, packageId)
			);
		}),
		"We couldn't read this project's package.json.",
	);
}

export async function runPackageManagerOperation(
	projectRoot: string,
	operation: {
		readonly args: ReadonlyArray<string>;
		readonly command: string;
	},
) {
	const exit = await runCliEffect(
		Subprocess.run({
			command: operation.command,
			args: operation.args,
			cwd: projectRoot,
			timeoutMs: LONG_RUNNING_TIMEOUT_MS,
			outputMode: "pipe",
		}),
	);

	return Exit.isSuccess(exit);
}

async function loadProjectRegistryData(
	projectRoot: string,
	registryIds: ReadonlyArray<string>,
) {
	return registryIds.length === 0
		? loadDefinitionRegistry()
		: await loadDefinitionRegistry({
				importRegistry: importRegistryPackage,
				projectRoot,
				registries: registryIds,
			});
}

export async function loadProjectRegistry(
	projectRoot: string,
	registryIds: ReadonlyArray<string>,
) {
	try {
		return await loadProjectRegistryData(projectRoot, registryIds);
	} catch (error) {
		if (error instanceof RegistryLoadError) {
			log.error(error.message);
			process.exit(1);
		}

		throw error;
	}
}

function discoveryWarning(action: string, error: unknown) {
	const detail = error instanceof Error ? error.message : String(error);
	return `We couldn't ${action} (${detail}), so we're showing the first-party catalog.`;
}

export async function loadDiscoveryRegistry(projectRoot: string) {
	const absoluteProjectRoot = resolve(projectRoot);
	const manifestResult = await runCliEffectValue(
		refuseUnknownLockfile(absoluteProjectRoot).pipe(
			Effect.andThen(State.readManifest(absoluteProjectRoot)),
			Effect.catchTag("StateError", (error) =>
				error.reason === "manifest-missing" ? Effect.void : Effect.fail(error),
			),
			Effect.result,
		),
	);

	if (Result.isFailure(manifestResult)) {
		if (manifestResult.failure.reason === "schema-version-unknown")
			return reportLifecycleFailure(manifestResult.failure, "");

		log.warn(
			discoveryWarning(
				"read this project's Forge metadata",
				manifestResult.failure,
			),
			{ output: process.stderr },
		);

		return loadDefinitionRegistry();
	}

	const registryIds = manifestResult.success?.registries ?? [];
	if (registryIds.length === 0) return loadDefinitionRegistry();

	try {
		return await loadProjectRegistryData(absoluteProjectRoot, registryIds);
	} catch (error) {
		log.warn(discoveryWarning("load this project's registries", error), {
			output: process.stderr,
		});

		return loadDefinitionRegistry();
	}
}

async function planInstalledProject(
	projectRoot: string,
	config: Manifest["config"],
	installs: ReadonlyArray<InstallRecord>,
	providedCommandVersions?: Readonly<Record<string, string>>,
	registryIds?: ReadonlyArray<string>,
	seed?: InstalledPlanningSeed,
) {
	const loadedRegistry = await loadProjectRegistry(
		projectRoot,
		registryIds ?? [],
	);

	return runLifecycleEffect(
		Effect.gen(function* () {
			const commandVersions =
				providedCommandVersions ??
				(yield* readWorkspaceCommandVersions(
					projectRoot,
					config satisfies ForgeConfig,
				));

			const planner = yield* Planner;
			return yield* planner.planInstalled(
				projectRoot,
				config,
				installs,
				loadedRegistry.registry,
				commandVersions,
				loadedRegistry.descriptors,
				registryIds,
				seed,
			);
		}),
		"We couldn't plan this change.",
	);
}

export async function generatedRemovalPaths(
	projectRoot: string,
	config: Manifest["config"],
	installs: ReadonlyArray<InstallRecord>,
	registryIds: Manifest["registries"],
	modules: ReadonlyArray<DiscoveredModule>,
	records: Manifest["modules"],
	roots: ReadonlyArray<string>,
) {
	const plan = await planInstalledProject(
		projectRoot,
		config,
		installs,
		undefined,
		registryIds,
		{ modules, records },
	);

	return Object.values(plan.lockfile.artifacts)
		.filter(
			(artifact) =>
				artifact.generated === true &&
				roots.some(
					(root) =>
						artifact.path === root || artifact.path.startsWith(`${root}/`),
				),
		)
		.map((artifact) => artifact.path);
}

export async function applyInstalledPlan(
	projectRoot: string,
	config: Manifest["config"],
	installs: ReadonlyArray<InstallRecord>,
	providedCommandVersions?: Readonly<Record<string, string>>,
	registryIds?: ReadonlyArray<string>,
	options: ApplyOptions = {},
	seed?: InstalledPlanningSeed,
) {
	const manifest = await runCliEffectValue(
		State.readManifestOrDefault(projectRoot),
	);

	if (seed?.directoryMoves === undefined) {
		const modules =
			seed?.modules ??
			(await runCliEffectValue(ConfigStore.discover(projectRoot)));

		refusePendingWebAppRenames({ config, manifest, modules, projectRoot });
	}

	const plan = await planInstalledProject(
		projectRoot,
		config,
		installs,
		providedCommandVersions,
		registryIds,
		seed,
	);

	const packageJsonPaths = [
		...plan.writes.map((write) => write.path),
		...plan.removals,
	].filter((path) => basename(path) === "package.json");

	const before = await runCliEffectValue(
		dependencySnapshot(projectRoot, packageJsonPaths),
	);

	const result = await applyLifecyclePlan(
		projectRoot,
		{
			...(plan.directoryMoves === undefined
				? {}
				: { directoryMoves: plan.directoryMoves }),
			...(plan.generatedRemovals === undefined
				? {}
				: { generatedRemovals: plan.generatedRemovals }),
			lockfile: plan.lockfile,
			manifest: plan.manifest,
			...(plan.removalRootRelocations === undefined
				? {}
				: { removalRootRelocations: plan.removalRootRelocations }),
			removals: plan.removals,
			...(plan.removedRoots === undefined
				? {}
				: { removedRoots: plan.removedRoots }),
			writes: plan.writes.map((write) => ({
				artifactId: write.artifactId,
				content: write.content,
				path: write.path,
				...(write.update === undefined ? {} : { update: write.update }),
				...(write.group === undefined ? {} : { group: write.group }),
			})),
		},
		options,
	);

	const after = await runCliEffectValue(
		dependencySnapshot(projectRoot, packageJsonPaths),
	);

	const replacedRuntime = announcedRuntime(manifest.config);
	if (replacedRuntime !== undefined && announcedRuntime(config) === undefined)
		log.info(
			`We don't support ${projectRuntimes.label(replacedRuntime)} yet, so this project's runtime is now Node.js.`,
		);

	return {
		...result,
		dependenciesChanged: before.some((entry, index) => entry !== after[index]),
	};
}
