import { resolve } from "node:path";
import { log } from "@clack/prompts";
import {
	Apply,
	type ApplyOptions,
	type ApplyPlan,
	type ApplyPreview,
	ApplyRefused,
	type ApplyResult,
	CommandInterrupted,
	ConfigStore,
	commandLabel,
	type DeclinedChange,
	type DiscoveredModule,
	type InstalledPlanningSeed,
	type InstallRecord,
	inspectAddons,
	isPackageManager,
	LockfileMissing,
	type Manifest,
	ManifestMissing,
	OlderCli,
	type PackageManager,
	Planner,
	packageManagerCommand,
	readPersistedCommandVersions,
	runtimeCommand,
	type StarterRelease,
	State,
	type StateBundle,
	sourcePath,
	UnknownStateVersion,
	UnsupportedRegistries,
} from "@ryuugg/core";
import {
	backends,
	type ForgeConfig,
	loadDefinitionRegistry,
	probeWorkspaceCommandVersions,
	projectRuntimes,
	recordsUnstyledUi,
} from "@ryuugg/generators";
import { Effect, Exit, FileSystem, Result } from "effect";
import type { RunMode } from "../cli";
import {
	webAppConfigShapeIssue,
	withFrameworkPlatforms,
} from "../config/schema";
import {
	conflictsOf,
	fail,
	recordChanges,
	recordEnding,
	refusalsOf,
} from "../outcome";
import { runMode } from "../run";
import {
	type CliServices,
	endCommand,
	failureFromCause,
	runCliEffect,
	runCliEffectValue,
} from "../runtime";
import {
	dependencyFingerprint,
	tracksDependencies,
} from "../utils/dependencies";
import { interruptedMessage } from "../utils/interrupted";
import { listAnd } from "../utils/list";
import { refusalMessage } from "../utils/refusal";
import {
	canResolveInteractively,
	isInteractiveLifecycleSession,
	promptForConflictResolutions,
} from "./interactive-resolution";
import {
	commandWithResolution,
	isResolvable,
	refusalWithGuidance,
	withResolutionCommand,
} from "./resolution";
import { pendingWebAppRenameIssue } from "./web-app-renames";

function dependencySnapshot(projectRoot: string, paths: ReadonlyArray<string>) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		return yield* Effect.forEach(paths, (path) =>
			fs.readFileString(resolve(projectRoot, path)).pipe(
				Effect.map((raw) => dependencyFingerprint(path, raw)),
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
		Effect.catch((error) =>
			error instanceof UnknownStateVersion ? Effect.fail(error) : Effect.void,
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

export function reportLifecycleFailure(
	failure: { readonly message: string },
	failureMessage: string,
): never {
	const refusal = refusalMessage(failure);
	if (refusal !== undefined) fail(refusal);

	if (
		failure instanceof UnknownStateVersion ||
		failure instanceof OlderCli ||
		failure instanceof UnsupportedRegistries ||
		failure instanceof LockfileMissing ||
		failure instanceof CommandInterrupted
	)
		fail(failure.message);

	const hideValues =
		runMode() === "diff" &&
		failure instanceof ApplyRefused &&
		failure.preflight.hasConflicts;

	const conflicts =
		failure instanceof ApplyRefused ? conflictsOf(failure, hideValues) : [];

	const message = hideValues
		? [
				...(failure.preflight.refusals ?? []).map(
					({ path, reason }) => `Forge refused to change ${path} (${reason}).`,
				),
				`Resolve the conflicts in ${listAnd.format(conflicts.map(({ path, key }) => (key ? `${path} -> ${key}` : path)))}. Forge hid the conflicting values.`,
			].join("\n")
		: failure.message;

	const detail =
		failure instanceof ApplyRefused
			? refusalWithGuidance(failure, message)
			: message;

	const sentence = `${failureMessage} ${detail.endsWith(".") ? detail.slice(0, -1) : detail}.`;
	if (!(failure instanceof ApplyRefused && isResolvable(failure)))
		fail(sentence);

	log.error(sentence);
	recordEnding({
		status: "refused",
		message: sentence,
		conflicts,
		refusals: refusalsOf(failure),
	});

	endCommand(2);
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

export function reportApplied(result: ApplyResult): ApplyResult {
	recordChanges(result);

	for (const release of result.released) log.info(releasedLine(release));

	if (result.mergedByLine.length > 0)
		log.warn(
			`We merged your edits with Forge's changes in ${listAnd.format(result.mergedByLine)}. Check ${result.mergedByLine.length === 1 ? "it" : "them"} before you commit, since a clean merge can still break code.`,
		);

	if (result.declined.length === 0) return result;

	const count = result.declined.length;
	log.warn(
		`We kept your version of ${count} ${count === 1 ? "file" : "files"} and skipped Forge's changes to ${count === 1 ? "it" : "them"}:\n${result.declined.map(declinedLine).join("\n")}`,
	);

	return result;
}

function fileList(heading: string, paths: ReadonlyArray<string>) {
	return paths.length === 0
		? []
		: [heading, ...paths.map((path) => `  ${path}`)];
}

function changeCount(preview: ApplyPreview) {
	return preview.written.length + preview.removed.length + preview.moved.length;
}

function pendingCount(preview: ApplyPreview) {
	return (
		changeCount(preview) +
		preview.result.declined.length +
		preview.result.released.length
	);
}

export function previewLines(
	command: ReadonlyArray<string>,
	preview: ApplyPreview,
	mode: Exclude<RunMode, "apply">,
): ReadonlyArray<string> {
	const changes = changeCount(preview);
	const pending = pendingCount(preview);
	const label = commandLabel(command);
	const summary =
		changes > 0
			? `${label} would make ${changes} ${changes === 1 ? "change" : "changes"}.`
			: mode === "check" && pending === 0
				? "This project is up to date."
				: `${label} wouldn't change any of your files.`;

	return [
		summary,
		...fileList("It would write:", preview.written),
		...fileList("It would remove:", preview.removed),
		...fileList(
			"It would move:",
			preview.moved.map(({ from, to }) => `${from} to ${to}`),
		),
		...(preview.diff && preview.moved.length
			? [
					"The patch covers managed files and regular files tracked by Git in these folders.",
				]
			: []),
		...fileList("It would keep:", preview.diff?.kept ?? []),
		...(preview.diff?.omitted.map(
			({ path, reason }) => `The patch omits ${path} (${reason}).`,
		) ?? []),
		...preview.result.declined.map(
			(change) =>
				`It would keep your version of ${change.path} and save Forge's change as a diff.`,
		),
		...preview.result.released.map(releasedLine),
		...(preview.result.mergedByLine.length === 0
			? []
			: [
					`It would merge your edits with Forge's changes in ${listAnd.format(preview.result.mergedByLine)}.`,
				]),
		mode !== "check" || pending === 0
			? "Nothing was written."
			: changes > 0
				? `Run ${label} to apply ${changes === 1 ? "it" : "them"}.`
				: `Run ${label} to record ${pending === 1 ? "this" : "these"}.`,
	];
}

export function previewExitStatus(
	preview: ApplyPreview,
	mode: Exclude<RunMode, "apply">,
): 0 | 2 {
	return mode === "check" && pendingCount(preview) > 0 ? 2 : 0;
}

function withoutLocalEnv(preview: ApplyPreview): ApplyPreview {
	const written = preview.written.filter((path) => path !== ".env");
	return { ...preview, written, result: { ...preview.result, written } };
}

export async function previewLifecyclePlan(
	projectRoot: string,
	plan: ApplyPlan,
	options: ApplyOptions,
	mode: Exclude<RunMode, "apply">,
): Promise<ApplyPreview> {
	const exit = await runCliEffect(
		Apply.previewPlan(projectRoot, plan, { ...options, diff: mode === "diff" }),
	);

	if (Exit.isSuccess(exit)) return exit.value;

	return reportLifecycleFailure(
		failureFromCause(exit.cause),
		"Forge would stop without changing anything.",
	);
}

export function endWithPreview(
	command: ReadonlyArray<string>,
	planned: ApplyPreview,
	mode: Exclude<RunMode, "apply">,
): never {
	const preview = mode === "check" ? withoutLocalEnv(planned) : planned;
	const lines = previewLines(command, preview, mode);
	log.info(lines.join("\n"));

	const status = previewExitStatus(preview, mode);
	recordEnding({
		status: "preview",
		message: lines[0] ?? "",
		changes: preview,
		next: pendingCount(preview) > 0 ? commandLabel(command) : null,
	});

	return endCommand(status);
}

export async function applyLifecyclePlan(
	projectRoot: string,
	plan: ApplyPlan,
	options: ApplyOptions,
): Promise<ApplyResult> {
	const apply = (applyOptions: ApplyOptions) =>
		Apply.applyPlan(projectRoot, plan, withResolutionCommand(applyOptions));

	const exit = await runCliEffect(apply(options));
	if (Exit.isSuccess(exit)) return reportApplied(exit.value);

	const failure = failureFromCause(exit.cause);
	if (
		failure instanceof ApplyRefused &&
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
	readonly journal: StateBundle | undefined;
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
	command: string,
): Promise<ManagedProject> {
	const absoluteProjectRoot = resolve(projectRoot);
	const journal = await runLifecycleEffect(
		State.readStateBundle(absoluteProjectRoot),
		"We couldn't read this project's Forge metadata.",
	);

	if (journal !== undefined && journal.command?.[0] !== command)
		fail(interruptedMessage(absoluteProjectRoot, journal));

	const manifest = await runLifecycleEffect(
		State.readLockfile(absoluteProjectRoot).pipe(
			Effect.andThen(State.readManifest(absoluteProjectRoot)),
			Effect.tap((manifest) =>
				State.refuseOlderCli(absoluteProjectRoot, manifest),
			),
			Effect.catchTag("ManifestMissing", () => Effect.void),
		),
		"We couldn't read this project's Forge metadata.",
	);

	if (manifest === undefined) fail(lifecycleUnavailableMessage());

	if (manifest.imports)
		await runCliEffectValue(inspectAddons(absoluteProjectRoot, manifest));

	const shapeIssue = webAppConfigShapeIssue(manifest.config);
	if (shapeIssue !== undefined) fail(shapeIssue);

	const modules = await runLifecycleEffect(
		ConfigStore.discover(absoluteProjectRoot),
		"We couldn't read this project's modules.",
	);

	if (Object.keys(manifest.config).length === 0)
		fail(lifecycleUnavailableMessage());

	const backend = backends.normalize(manifest.config.backend);
	const config = withFrameworkPlatforms(
		withOfferedRuntime(
			backend === undefined ? manifest.config : { ...manifest.config, backend },
		),
	);

	const normalizedManifest = { ...manifest, config };
	const project = {
		config,
		journal,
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

function refusePendingWebAppRenames(
	project: Pick<ManagedProject, "config" | "manifest" | "modules">,
): void {
	const issue = pendingWebAppRenameIssue(
		project.config,
		project.modules,
		project.manifest.modules,
	);

	if (issue === undefined) return;

	fail(issue);
}

export async function guardDiscovery(
	projectRoot: string,
	view: "catalog" | "first-party" | "import" = "catalog",
) {
	const absoluteProjectRoot = resolve(projectRoot);
	const state = await runCliEffectValue(
		refuseUnknownLockfile(absoluteProjectRoot).pipe(
			Effect.andThen(State.readManifest(absoluteProjectRoot)),
			Effect.result,
		),
	);

	if (Result.isSuccess(state) && view === "first-party") return [];

	const entries = Result.isSuccess(state)
		? await runCliEffectValue(
				Effect.result(inspectAddons(absoluteProjectRoot, state.success)),
			)
		: Result.fail(state.failure);

	if (Result.isSuccess(entries)) return entries.success;

	const { failure } = entries;
	if (view === "import" && Result.isSuccess(state)) throw failure;
	if (failure instanceof ManifestMissing) return [];
	if (failure instanceof UnknownStateVersion) fail(failure.message);

	log.warn(
		failure instanceof UnsupportedRegistries || failure instanceof OlderCli
			? failure.message
			: `We couldn't read this project's Forge metadata (${failure.message}), so we're showing the first-party catalog.`,
		{ output: process.stderr },
	);

	return [];
}

async function planInstalledProject(
	projectRoot: string,
	config: Manifest["config"],
	installs: ReadonlyArray<InstallRecord>,
	providedCommandVersions?: Readonly<Record<string, string>>,
	seed?: InstalledPlanningSeed,
) {
	const { registry } = loadDefinitionRegistry();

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
				registry,
				commandVersions,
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
	modules: ReadonlyArray<DiscoveredModule>,
	records: Manifest["modules"],
	roots: ReadonlyArray<string>,
) {
	const plan = await planInstalledProject(
		projectRoot,
		config,
		installs,
		undefined,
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
	providedCommandVersions: Readonly<Record<string, string>> | undefined,
	options: ApplyOptions & { readonly command: ReadonlyArray<string> },
	seed?: InstalledPlanningSeed,
) {
	const manifest = await runCliEffectValue(
		State.readManifestOrDefault(projectRoot),
	);

	if (seed?.directoryMoves === undefined) {
		const modules =
			seed?.modules ??
			(await runCliEffectValue(ConfigStore.discover(projectRoot)));

		refusePendingWebAppRenames({ config, manifest, modules });
	}

	const dropsUi = recordsUnstyledUi(config, installs);
	if (dropsUi)
		log.info(
			"We're removing the UI package because this project has no styling framework. Run forge add tailwind to bring it back.",
		);

	const plan = await planInstalledProject(
		projectRoot,
		config,
		dropsUi
			? installs.filter((install) => install.definitionId !== "ui")
			: installs,
		providedCommandVersions,
		seed,
	);

	const applyPlan: ApplyPlan = {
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
	};

	const mode = runMode();
	if (mode !== "apply") {
		const preview = await previewLifecyclePlan(
			projectRoot,
			applyPlan,
			withResolutionCommand(options),
			mode,
		);

		return endWithPreview(
			commandWithResolution(options.command, options.resolutionPolicy),
			preview,
			mode,
		);
	}

	const dependencyPaths = [
		...plan.writes.map((write) => write.path),
		...plan.removals,
	].filter(tracksDependencies);

	const journal = await runCliEffectValue(State.readStateBundle(projectRoot));
	const resumedWrites = new Set(
		journal?.publication?.writes.map((write) => write.path),
	);

	const resumedDependencies = dependencyPaths.some((path) =>
		resumedWrites.has(path),
	);

	const before = await runCliEffectValue(
		dependencySnapshot(
			projectRoot,
			dependencyPaths.map((path) =>
				sourcePath(path, plan.directoryMoves ?? []),
			),
		),
	);

	const result = await applyLifecyclePlan(projectRoot, applyPlan, options);

	const after = await runCliEffectValue(
		dependencySnapshot(projectRoot, dependencyPaths),
	);

	const replacedRuntime = announcedRuntime(manifest.config);
	if (replacedRuntime !== undefined && announcedRuntime(config) === undefined)
		log.info(
			`We don't support ${projectRuntimes.label(replacedRuntime)} yet, so this project's runtime is now Node.js.`,
		);

	return {
		...result,
		dependenciesChanged:
			resumedDependencies ||
			before.some((entry, index) => entry !== after[index]),
	};
}
