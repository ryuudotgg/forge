import { join } from "node:path";
import { Context, Effect, FileSystem, Layer, Result } from "effect";
import {
	type AddonRequest,
	checkAddonRecovery,
	ownerConflict,
	planAddon,
} from "./addon-import";
import type { FileAttributes } from "./apply/attributes";
import { decideRemoval } from "./apply/decide-removal";
import {
	decideWrite,
	starterGroups,
	starterPolicy,
} from "./apply/decide-write";
import type { Decision } from "./apply/decision";
import { hashContent } from "./apply/disk";
import {
	observeRemoval,
	observeWrite,
	type Setting,
	settingOf,
} from "./apply/observe";
import { type PreviewDiff, previewDiff } from "./apply/preview-diff";
import {
	type ApplyChanges,
	type ApplyResult,
	commit,
	recoverInterruptedRun,
	rollForward,
	sameCommand,
} from "./apply/publish";
import { assemble, previewOf } from "./apply/transaction";
import type { FileUpdate, PlannedStarterGroup } from "./authoring";
import { CliVersion } from "./cli-version";
import {
	type ApplyRefusalReason,
	CommandInterrupted,
	ForgeError,
} from "./errors";
import type { DirectoryMove } from "./relocation";
import { State } from "./state";
import { encodeManifest, type Lockfile, type Manifest } from "./state-format";

export interface PlannedWrite {
	readonly packageKeys?: ReadonlySet<string>;
	readonly artifactId?: string;
	readonly content: string;
	readonly path: string;
	readonly update?: FileUpdate;
	readonly group?: PlannedStarterGroup;
}

export interface ApplyPlan {
	readonly scoped?: boolean;
	readonly attributes?: FileAttributes;
	readonly directoryMoves?: ReadonlyArray<DirectoryMove>;
	readonly baseContents?: Readonly<Record<string, string>>;
	readonly generatedRemovals?: ReadonlyArray<string>;
	readonly lockfile: Lockfile;
	readonly manifest: Manifest;
	readonly removalRootRelocations?: Readonly<Record<string, string>>;
	readonly removals: ReadonlyArray<string>;
	readonly removedRoots?: ReadonlyArray<string>;
	readonly writes: ReadonlyArray<PlannedWrite>;
}

export type {
	ApplyChanges,
	ApplyResult,
	DeclinedChange,
	DroppedEdit,
	PlannedMove,
	StarterRelease,
} from "./apply/publish";

export interface ApplyPreview extends ApplyChanges {
	readonly diff?: PreviewDiff;
	readonly result: ApplyResult;
}

export type ConflictResolution = "forge" | "user";

export type ResolutionPolicy = ConflictResolution | "user-files" | "refuse";

export type ApplyResolution =
	| { readonly resolution: ConflictResolution }
	| {
			readonly expected: {
				readonly forge: unknown;
				readonly user: unknown;
			};
			readonly resolution: ConflictResolution;
	  };

export interface DepartingAddons {
	readonly definitionIds: ReadonlyArray<string>;
	readonly committedPaths: ReadonlyArray<string>;
}

export interface ApplyOptions {
	readonly command?: ReadonlyArray<string>;
	readonly followUp?: string;
	readonly conflictResolutions?: Readonly<Record<string, ApplyResolution>>;
	readonly departing?: DepartingAddons;
	readonly resolutionPolicy?: ResolutionPolicy;
}

interface PreviewOptions extends ApplyOptions {
	readonly diff?: boolean;
}

export interface ApplyConflict {
	readonly base: unknown;
	readonly forge: unknown;
	readonly label: string;
	readonly resolvedBy: ReadonlyArray<ConflictResolution>;
	readonly user: unknown;
}

export interface ApplyRefusal {
	readonly reason: ApplyRefusalReason;
	readonly operation: "removal" | "write";
	readonly path: string;
	readonly resolvedBy: ReadonlyArray<ConflictResolution>;
}

export type { FileAttribute, FileAttributes } from "./apply/attributes";
export { describeConflictValue } from "./apply/refusals";

const identifyRun = Effect.fn("Apply.identifyRun")(function* (plan: ApplyPlan) {
	return yield* hashContent(
		JSON.stringify({
			config: encodeManifest(plan.manifest).config,
			adoption: plan.manifest.adoption,
			imports: plan.manifest.imports,
			installs: plan.manifest.installs,
		}),
	);
});

const decide = Effect.fn("Apply.decide")(function* (setting: Setting) {
	const { plan, policy, relocate } = setting;
	const decisions: Array<Decision> = [];
	const consumed = new Set<string>();
	const record = (decided: {
		readonly decision: Decision;
		readonly consumed: ReadonlyArray<string>;
	}) => {
		decisions.push(decided.decision);
		for (const label of decided.consumed) consumed.add(label);
	};

	for (const planned of plan.removals) {
		const observation = yield* observeRemoval(setting, planned);
		if (observation === undefined) continue;

		const decided = decideRemoval(observation, policy, relocate);
		if (Result.isFailure(decided)) return yield* decided.failure;

		record(decided.success);
	}

	const writeObservations = [];
	for (const planned of plan.writes)
		writeObservations.push(yield* observeWrite(setting, planned));

	const groups = starterGroups(writeObservations);
	const independent = [];
	const dependentStarters = [];
	for (const observation of writeObservations)
		if (observation.planned.group?.entry === undefined)
			independent.push(observation);
		else dependentStarters.push(observation);

	const customized = new Set<string>();
	for (const observation of [...independent, ...dependentStarters]) {
		const decided = decideWrite(
			observation,
			policy,
			starterPolicy(groups, observation, customized),
		);

		if (Result.isFailure(decided)) return yield* decided.failure;

		record(decided.success);

		const { decision } = decided.success;
		const { observed, planned } = observation;
		const content =
			decision._tag === "Write"
				? decision.content
				: decision._tag === "Keep" && observed._tag === "Present"
					? observed.file.content
					: undefined;

		if (content !== planned.content) customized.add(planned.path);
	}

	return { decisions, consumed, writeObservations, groups, customized };
});

function preserveDetached(setting: Setting) {
	const { plan, previousById } = setting;
	const detached = [...previousById].filter(([, file]) => file.detached);
	if (
		(plan.manifest.adoption || plan.lockfile.adoptionHash !== undefined) &&
		(detached.length ||
			Object.values(plan.lockfile.artifacts).some((file) => file.detached))
	)
		return Effect.fail(
			new ForgeError({
				message: "Forge can't adopt a workspace with detached files.",
			}),
		);

	if (!detached.length) return Effect.succeed(setting);

	const paths = new Map(
		detached.map(([id, file]) => [file.path.toLowerCase(), id]),
	);

	const reserved = [...paths.keys()];
	const conflict = (path: string) =>
		Effect.fail(
			new ForgeError({
				path,
				message: `Forge can't manage ${path} because it conflicts with a detached file. Choose a different destination or omit the conflicting addon.`,
			}),
		);

	for (const move of setting.pending) {
		const to = move.to.toLowerCase();
		for (const file of Object.values(setting.previousLockfile.artifacts)) {
			if (!file.detached || file.path.startsWith(`${move.from}/`)) continue;

			const path = file.path.toLowerCase();
			if (path === to || path.startsWith(`${to}/`) || to.startsWith(`${path}/`))
				return conflict(move.to);
		}
	}

	const { artifacts } = plan.lockfile;
	for (const [id, file] of Object.entries(artifacts)) {
		const owner = paths.get(file.path.toLowerCase());
		if (owner === undefined) continue;

		if (
			owner !== id ||
			file.definitionIds.length !== 1 ||
			file.definitionIds[0] !== previousById.get(owner)?.definitionIds[0]
		)
			return conflict(file.path);
	}

	for (const write of plan.writes) {
		const path = write.path.toLowerCase();
		const owner = paths.get(path);
		if (
			(owner !== undefined && (owner !== write.artifactId || write.group)) ||
			(write.group?.entry && paths.has(write.group.entry.toLowerCase())) ||
			reserved.some(
				(file) => path.startsWith(`${file}/`) || file.startsWith(`${path}/`),
			)
		)
			return conflict(write.path);
	}

	return Effect.succeed({
		...setting,
		plan: {
			...plan,
			writes: plan.writes.filter(
				(write) => !paths.has(write.path.toLowerCase()),
			),
			removals: plan.removals.filter((path) => !paths.has(path.toLowerCase())),
			lockfile: {
				...plan.lockfile,
				artifacts: { ...artifacts, ...Object.fromEntries(detached) },
			},
		},
	});
}

const makeApply = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const { version } = yield* CliVersion;

	const prepare = Effect.fn("Apply.prepare")(function* (
		projectRoot: string,
		proposed: ApplyPlan,
		options: ApplyOptions,
		target: string,
	) {
		const observed = yield* settingOf(projectRoot, proposed, options, target);
		const setting = yield* preserveDetached(observed);
		const { plan } = setting;
		const records = setting.previousManifest.imports;
		if (records) {
			const conflict = ownerConflict(records, [
				...Object.values(plan.lockfile.artifacts).map(
					(artifact) => artifact.path,
				),
				...plan.writes.map((write) => write.path),
				...plan.removals,
				...(plan.directoryMoves ?? []).flatMap((move) => [move.from, move.to]),
			]);

			if (conflict) return yield* conflict;
		}

		const decided = yield* decide(setting);
		const transaction = yield* assemble(setting, options, version, decided);
		const manifest = records
			? { ...transaction.manifest, imports: records }
			: transaction.manifest;

		return { transaction: { ...transaction, manifest }, decided };
	});

	const applyPlan = Effect.fn("Apply.applyPlan")(function* (
		projectRoot: string,
		plan: ApplyPlan,
		options: ApplyOptions = {},
	) {
		const target = yield* identifyRun(plan);
		const resumed = yield* recoverInterruptedRun(
			projectRoot,
			options.command,
			target,
		);

		if (resumed !== undefined) return resumed;

		const { transaction } = yield* prepare(projectRoot, plan, options, target);
		return yield* commit(projectRoot, transaction);
	});

	const previewPlan = Effect.fn("Apply.previewPlan")(function* (
		projectRoot: string,
		plan: ApplyPlan,
		options: PreviewOptions = {},
	) {
		const target = yield* identifyRun(plan);
		const journal = yield* State.readStateBundle(projectRoot);
		if (journal !== undefined)
			return yield* new CommandInterrupted({
				filePath: join(projectRoot, ".forge/state.json"),
				...(journal.command === undefined || journal.publication === undefined
					? {}
					: { interruptedCommand: journal.command }),
			});

		const { transaction, decided } = yield* prepare(
			projectRoot,
			plan,
			options,
			target,
		);

		const preview = previewOf(transaction);
		if (!options.diff) return preview;

		const diff = yield* previewDiff(projectRoot, transaction, decided);
		return { ...preview, diff };
	});

	const resume = Effect.fn("Apply.resume")(function* (
		projectRoot: string,
		command: ReadonlyArray<string>,
	) {
		const journal = yield* State.readStateBundle(projectRoot);
		if (
			journal?.publication === undefined ||
			!sameCommand(journal.command, command)
		)
			return undefined;

		const addon = yield* checkAddonRecovery(projectRoot, journal, command);
		return {
			...(addon ? { addon } : {}),
			result: yield* rollForward(projectRoot, journal.publication, command),
			followUp: journal.publication.followUp,
		};
	});

	const withFileSystem =
		<Args extends ReadonlyArray<unknown>, A, E, R>(
			method: (...args: Args) => Effect.Effect<A, E, R>,
		) =>
		(...args: Args) =>
			method(...args).pipe(Effect.provideService(FileSystem.FileSystem, fs));

	return {
		planAddon: (root: string, request: AddonRequest) =>
			planAddon(root, request, version),
		applyPlan: withFileSystem(applyPlan),
		previewPlan: withFileSystem(previewPlan),
		resume: withFileSystem(resume),
	};
});

type ApplyService = Effect.Success<typeof makeApply>;

export class Apply extends Context.Service<Apply, ApplyService>()("Apply") {
	static readonly Default = Layer.effect(Apply, makeApply);
	static readonly planAddon = (root: string, request: AddonRequest) =>
		Apply.use((service) => service.planAddon(root, request));
	static readonly applyPlan = (
		...args: Parameters<ApplyService["applyPlan"]>
	) => Apply.use((service) => service.applyPlan(...args));
	static readonly previewPlan = (
		...args: Parameters<ApplyService["previewPlan"]>
	) => Apply.use((service) => service.previewPlan(...args));
	static readonly resume = (...args: Parameters<ApplyService["resume"]>) =>
		Apply.use((service) => service.resume(...args));
}
