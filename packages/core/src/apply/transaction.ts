import { Effect } from "effect";
import type {
	ApplyConflict,
	ApplyOptions,
	ApplyPreview,
	ApplyRefusal,
} from "../apply";
import { unifiedDiff } from "../diff";
import { ApplyRefused, ForgeError } from "../errors";
import type { DirectoryMove } from "../relocation";
import {
	artifactDescriptorValid,
	artifactMatchesId,
	type Lockfile,
	type LockfileArtifact,
	type Manifest,
	type Publication,
	type StateBundle,
} from "../state-format";
import { isUserOwned } from "./attributes";
import type { CurrentRead, Decision, LockEffect, Observed } from "./decision";
import { hashContent, validateExistingBases } from "./disk";
import type { Setting, WriteObservation } from "./observe";
import { policyFor } from "./policy";
import {
	type ApplyChanges,
	type DeclinedChange,
	type DroppedEdit,
	reportResult,
	type StarterRelease,
} from "./publish";
import { classifyPreflight, preflightMessage } from "./refusals";

export type Approval =
	| { readonly _tag: "Hash"; readonly hash: string | undefined }
	| { readonly _tag: "Failed"; readonly error: ForgeError };

export interface Guard {
	readonly path: string;
	readonly expected: Observed;
	readonly goneIsFine: boolean;
	readonly refusal: ApplyRefusal;
}

export interface StagedWrite {
	readonly path: string;
	readonly content: string;
	readonly bom: boolean;
}

export interface Transaction {
	readonly settledReports?: ReadonlySet<string>;
	readonly imported?: Publication["imported"];
	readonly writes: ReadonlyArray<StagedWrite>;
	readonly removals: ReadonlyArray<string>;
	readonly moves: ReadonlyArray<DirectoryMove>;
	readonly approvals: ReadonlyMap<string, Approval>;
	readonly guards: ReadonlyArray<Guard>;
	readonly relocate: (path: string) => string;
	readonly manifest: Manifest;
	readonly lockfile: Lockfile;
	readonly bases: ReadonlyMap<string, string>;
	readonly previousBaseHashes: ReadonlySet<string>;
	readonly previousState: StateBundle;
	readonly report: Publication["report"];
	readonly declined: ReadonlyArray<DeclinedChange>;
	readonly applied: ApplyChanges;
	readonly followUp: string | undefined;
}

export interface Decisions {
	readonly customized: ReadonlySet<string>;
	readonly decisions: ReadonlyArray<Decision>;
	readonly consumed: ReadonlySet<string>;
	readonly writeObservations: ReadonlyArray<WriteObservation>;
	readonly groups: ReadonlyMap<
		string,
		{
			readonly grouped: boolean;
			readonly paths: ReadonlyArray<string>;
			readonly heldBy: ReadonlyArray<string>;
		}
	>;
}

interface Tally {
	readonly writes: Array<StagedWrite>;
	readonly removals: Array<string>;
	readonly removalReads: Map<string, CurrentRead>;
	readonly guards: Array<Guard>;
	readonly lock: Array<LockEffect>;
	readonly refusals: Array<ApplyRefusal>;
	readonly conflicts: Array<ApplyConflict>;
	readonly retained: Array<string>;
	readonly dropped: Array<DroppedEdit>;
	readonly mergedByLine: Array<string>;
	readonly declined: Array<DeclinedChange>;
	readonly released: Set<string>;
}

function declinedChange(
	path: string,
	before: string,
	after: string,
): DeclinedChange | undefined {
	const diff = unifiedDiff(path, before, after);
	if (diff === "") return undefined;

	const body = diff.split("\n").slice(2);
	return {
		path,
		diff,
		added: body.filter((line) => line.startsWith("+")).length,
		removed: body.filter((line) => line.startsWith("-")).length,
		diffPath: `.forge/declined/${path}.diff`,
	};
}

function tallyNotices(tally: Tally, decision: Decision) {
	for (const notice of decision.notices ?? [])
		if (notice._tag === "Retained") tally.retained.push(notice.path);
		else if (notice._tag === "Dropped")
			tally.dropped.push({ path: notice.path, lines: notice.lines });
		else if (notice._tag === "MergedByLine")
			tally.mergedByLine.push(notice.path);
		else {
			const change = declinedChange(notice.path, notice.before, notice.after);
			if (change !== undefined) tally.declined.push(change);
		}
}

function tallyWrite(
	tally: Tally,
	decision: Extract<Decision, { readonly _tag: "Write" }>,
) {
	const current =
		decision.observed._tag === "Present" ? decision.observed.file : undefined;

	tally.writes.push({
		path: decision.path,
		content: decision.content,
		bom: current?.bom === true,
	});

	if (decision.operation === "removal")
		tally.removalReads.set(
			decision.path,
			current === undefined
				? { _tag: "Unread" }
				: { _tag: "Read", file: current },
		);
}

function tallyDecision(tally: Tally, decision: Decision) {
	tallyNotices(tally, decision);
	if (decision.lock !== undefined) tally.lock.push(decision.lock);
	if (decision.guard !== undefined)
		tally.guards.push({
			path: decision.path,
			expected: decision.observed,
			goneIsFine: decision._tag === "Remove",
			refusal: decision.guard,
		});

	if (decision._tag === "Write") tallyWrite(tally, decision);
	else if (decision._tag === "Remove") {
		tally.removals.push(decision.path);
		tally.removalReads.set(decision.path, decision.read);
	} else if (decision._tag === "Release") tally.released.add(decision.groupKey);
	else if (decision._tag === "Refuse") tally.refusals.push(decision.refusal);
	else if (decision._tag === "Conflict")
		tally.conflicts.push(...decision.conflicts);
}

function tally(decisions: ReadonlyArray<Decision>): Tally {
	const result: Tally = {
		writes: [],
		removals: [],
		removalReads: new Map(),
		guards: [],
		lock: [],
		refusals: [],
		conflicts: [],
		retained: [],
		dropped: [],
		mergedByLine: [],
		declined: [],
		released: new Set(),
	};

	for (const decision of decisions) tallyDecision(result, decision);
	return result;
}

function approvals(
	result: Tally,
	writeObservations: ReadonlyArray<WriteObservation>,
): ReadonlyMap<string, Approval> {
	const approved = new Map<string, Approval>();
	for (const [path, read] of result.removalReads)
		approved.set(
			path,
			read._tag === "Read"
				? { _tag: "Hash", hash: read.file.hash }
				: read._tag === "Failed"
					? { _tag: "Failed", error: read.error }
					: { _tag: "Hash", hash: undefined },
		);

	for (const observation of writeObservations)
		approved.set(observation.file.path, {
			_tag: "Hash",
			hash:
				observation.observed._tag === "Present"
					? observation.observed.file.hash
					: undefined,
		});

	return approved;
}

function releases(
	groups: Decisions["groups"],
	released: ReadonlySet<string>,
): Array<StarterRelease> {
	const result: Array<StarterRelease> = [];
	const ungrouped = [...groups]
		.flatMap(([key, group]) =>
			released.has(key) && !group.grouped ? group.paths : [],
		)
		.sort();

	if (ungrouped.length > 0)
		result.push({ paths: ungrouped, heldBy: [...ungrouped] });

	for (const [key, group] of groups)
		if (released.has(key) && group.grouped)
			result.push({
				paths: [...group.paths].sort(),
				heldBy: [...group.heldBy].sort(),
			});

	return result;
}

const applyLock = Effect.fn("Apply.applyLock")(function* (
	planned: Lockfile["artifacts"],
	effects: ReadonlyArray<LockEffect>,
) {
	const artifacts: Record<string, LockfileArtifact> = Object.fromEntries(
		Object.entries(planned).map(([id, artifact]) => [id, { ...artifact }]),
	);

	const preserved = new Map<string, string>();
	for (const effect of effects)
		if (effect._tag === "Drop") delete artifacts[effect.id];
		else if (effect._tag === "Set") {
			artifacts[effect.id] = effect.artifact;

			if (effect.preservedBase !== undefined)
				preserved.set(effect.id, effect.preservedBase);
		} else
			artifacts[effect.id] = {
				...effect.artifact,
				hash: yield* hashContent(effect.content),
			};

	return { artifacts, preserved };
});

function refuseRun(
	setting: Setting,
	refusals: ReadonlyArray<ApplyRefusal>,
	conflicts: ReadonlyArray<ApplyConflict>,
) {
	const preflight = {
		...classifyPreflight(refusals, conflicts),
		...(setting.plan.removedRoots === undefined
			? {}
			: {
					outsideRemoval: [
						...new Set(
							[
								...refusals.map((refusal) => refusal.path),
								...conflicts.map(
									(conflict) =>
										conflict.label.split(" -> ")[0] ?? conflict.label,
								),
							].filter(
								(path) => policyFor(setting.policy, path, "forge") !== "forge",
							),
						),
					].sort(),
				}),
	};

	const refusal = refusals.length === 1 ? refusals[0] : undefined;
	if (refusal !== undefined && conflicts.length === 0)
		return new ApplyRefused({
			path: refusal.path,
			message: preflightMessage([refusal], []),
			preflight,
		});

	return new ApplyRefused({
		path: refusals.length === 0 ? "managed surfaces" : "managed files",
		message: preflightMessage(refusals, conflicts),
		preflight,
	});
}

const dropUserOwned = Effect.fn("Apply.dropUserOwned")(function* (
	setting: Setting,
	artifacts: Record<string, LockfileArtifact>,
) {
	for (const [id, artifact] of Object.entries(artifacts)) {
		if (!isUserOwned(setting.plan.attributes, artifact.path)) continue;
		if (artifact.base !== undefined)
			return yield* new ForgeError({
				path: artifact.path,
				message: "Managed Base Forbidden",
			});

		delete artifacts[id];
	}
});

const collectBases = Effect.fn("Apply.collectBases")(function* (
	setting: Setting,
	artifacts: Lockfile["artifacts"],
	preserved: ReadonlyMap<string, string>,
) {
	const contents = new Map(
		setting.plan.writes.flatMap((write) =>
			write.artifactId === undefined ? [] : [[write.artifactId, write.content]],
		),
	);

	for (const [id, content] of [
		...Object.entries(setting.plan.baseContents ?? {}),
		...preserved,
	])
		contents.set(id, content);

	const bases = new Map<string, string>();
	for (const [id, artifact] of Object.entries(artifacts)) {
		const fail = (message: string) =>
			new ForgeError({ path: artifact.path, message });

		if (!artifactMatchesId(id, artifact))
			return yield* fail(`Artifact Id Mismatch: ${artifact.path}`);

		if (artifact.base === undefined) continue;
		if (!artifactDescriptorValid(artifact))
			return yield* fail("Managed Base Forbidden");

		const content = contents.get(id);
		if (content === undefined)
			return yield* fail("Managed Base Content Missing");

		if ((yield* hashContent(content)) !== artifact.base.hash)
			return yield* fail("Managed Base Hash Mismatch");

		bases.set(artifact.base.hash, content);
	}

	return bases;
});

function byPath<A extends { readonly path: string }>(left: A, right: A) {
	return left.path.localeCompare(right.path);
}

export const assemble = Effect.fn("Apply.assemble")(function* (
	setting: Setting,
	options: ApplyOptions,
	cliVersion: string,
	decided: Decisions,
) {
	const result = tally(decided.decisions);
	const { artifacts, preserved } = yield* applyLock(
		setting.plan.lockfile.artifacts,
		result.lock,
	);

	const released = releases(decided.groups, result.released);

	for (const label of setting.policy.requests.keys())
		if (!decided.consumed.has(label))
			return yield* new ForgeError({
				path: label,
				message: `Resolution Label Unknown: ${label}`,
			});

	if (result.refusals.length > 0 || result.conflicts.length > 0)
		return yield* refuseRun(setting, result.refusals, result.conflicts);

	yield* dropUserOwned(setting, artifacts);

	const lockfile = { ...setting.plan.lockfile, artifacts } satisfies Lockfile;
	const bases = yield* collectBases(setting, artifacts, preserved);
	const previousBaseHashes = new Set(
		Object.values(setting.previousLockfile.artifacts).flatMap((artifact) =>
			artifact.base === undefined ? [] : [artifact.base.hash],
		),
	);

	yield* validateExistingBases(setting.projectRoot, bases, previousBaseHashes);
	const report = {
		released: released.sort((left, right) =>
			String(left.paths).localeCompare(String(right.paths)),
		),
		retained: result.retained.sort(),
		dropped: result.dropped.sort(byPath),
		mergedByLine: result.mergedByLine.sort(),
		declined: result.declined.sort(byPath),
	};

	const { relocate, pending } = setting;
	return {
		...(setting.plan.scoped
			? {
					settledReports: new Set([
						...setting.plan.writes
							.filter((write) => !write.packageKeys)
							.map((write) => write.path),
						...setting.plan.removals,
						...result.declined.map((change) => change.path),
					]),
				}
			: {}),
		writes: result.writes,
		removals: result.removals,
		moves: pending,
		approvals: approvals(result, decided.writeObservations),
		guards: result.guards,
		relocate,
		manifest: { ...setting.plan.manifest, cliVersion },
		lockfile,
		bases,
		previousBaseHashes,
		previousState: {
			...(options.command === undefined ? {} : { command: options.command }),
			lockfile: setting.previousLockfile,
			manifest: setting.previousManifest,
			target: setting.target,
		},
		report,
		declined: result.declined,
		applied: {
			written: result.writes.map((write) => relocate(write.path)).sort(),
			removed: result.removals.map(relocate).sort(),
			moved: pending.map(({ from, to }) => ({ from, to })),
		},
		followUp: options.followUp,
	} satisfies Transaction;
});

export function previewOf(transaction: Transaction): ApplyPreview {
	return {
		...transaction.applied,
		result: reportResult(transaction.report, false, transaction.applied),
	};
}
