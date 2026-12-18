import { rmdir } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { Effect, FileSystem, Result } from "effect";
import { addonError, addonFile, addonHash } from "../addon-files";
import { CommandInterrupted, commandLabel, ForgeError } from "../errors";
import { formatJson } from "../format/json";
import { BYTE_ORDER_MARK } from "../merge/json-document";
import { State } from "../state";
import {
	encodeLockfile,
	encodeManifest,
	encodeStateBundle,
	type Lockfile,
	type Publication,
} from "../state-format";
import {
	currentHash,
	ensureContained,
	hashContent,
	holdsModule,
	pathExists,
	validateExistingBases,
} from "./disk";
import { refused } from "./refusals";
import type { Guard, Transaction } from "./transaction";

export interface ApplyChanges {
	readonly written: ReadonlyArray<string>;
	readonly removed: ReadonlyArray<string>;
	readonly moved: ReadonlyArray<PlannedMove>;
}

export interface PlannedMove {
	readonly from: string;
	readonly to: string;
}

export interface StarterRelease {
	readonly paths: ReadonlyArray<string>;
	readonly heldBy: ReadonlyArray<string>;
}

export interface DroppedEdit {
	readonly path: string;
	readonly lines: string;
}

export interface DeclinedChange {
	readonly path: string;
	readonly diff: string;
	readonly added: number;
	readonly removed: number;
	readonly diffPath: string | undefined;
}

export interface ApplyResult extends ApplyChanges {
	readonly released: ReadonlyArray<StarterRelease>;
	readonly retained: ReadonlyArray<string>;
	readonly declined: ReadonlyArray<DeclinedChange>;
	readonly dropped: ReadonlyArray<DroppedEdit>;
	readonly mergedByLine: ReadonlyArray<string>;
}

export function publishedChanges(publication: Publication): ApplyChanges {
	const visible = (path: string) =>
		!publication.imported || path.startsWith("tooling/addons/");

	return {
		written: publication.writes
			.map((write) => write.path)
			.filter(visible)
			.sort(),
		removed: publication.removals
			.map((removal) => removal.path)
			.filter(visible)
			.sort(),
		moved: publication.moves.map(({ from, to }) => ({ from, to })),
	};
}

export function reportResult(
	report: Publication["report"],
	reportsSaved: boolean,
	changes: ApplyChanges,
): ApplyResult {
	return {
		written: changes.written,
		removed: changes.removed,
		moved: changes.moved,
		released: report.released,
		retained: report.retained,
		dropped: report.dropped,
		mergedByLine: report.mergedByLine,
		declined: report.declined.map((change) => ({
			...change,
			diffPath: reportsSaved ? change.diffPath : undefined,
		})),
	};
}

interface Publishing {
	readonly projectRoot: string;
	readonly publication: Publication;
	readonly resuming: boolean;
	readonly changed: (path: string) => ForgeError;
}

const staged = (projectRoot: string, path: string) =>
	ensureContained(projectRoot, path).pipe(
		Effect.flatMap((fullPath) =>
			pathExists(fullPath, path).pipe(
				Effect.map((exists) => (exists ? fullPath : undefined)),
			),
		),
	);

const publishMoves = Effect.fn("Apply.publishMoves")(function* ({
	projectRoot,
	publication,
	resuming,
	changed,
}: Publishing) {
	const fs = yield* FileSystem.FileSystem;
	for (const move of publication.moves) {
		const from = yield* ensureContained(projectRoot, move.from);
		const to = yield* ensureContained(projectRoot, move.to);
		const moved =
			!(yield* pathExists(from, move.from)) && (yield* pathExists(to, move.to));

		if (
			moved &&
			resuming &&
			move.moduleId !== undefined &&
			!(yield* holdsModule(to, move.moduleId))
		)
			return yield* changed(move.to);

		if (moved) continue;

		if (
			resuming &&
			((yield* pathExists(to, move.to)) ||
				(move.moduleId !== undefined &&
					!(yield* holdsModule(from, move.moduleId))))
		)
			return yield* changed(move.from);

		yield* fs.makeDirectory(dirname(to), { recursive: true }).pipe(
			Effect.andThen(fs.rename(from, to)),
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: move.from,
						message: `We couldn't move ${move.from}. Run forge update again. Do not restore the folders with Git.`,
						cause,
					}),
			),
		);
	}
});

const publishRemovals = Effect.fn("Apply.publishRemovals")(function* ({
	projectRoot,
	publication,
	changed,
}: Publishing) {
	const fs = yield* FileSystem.FileSystem;
	const replacements = new Map(
		publication.writes.map((write) => [write.path, write.after]),
	);

	for (const removal of publication.removals) {
		const current = yield* (publication.imported ? addonHash : currentHash)(
			projectRoot,
			removal.path,
		);

		if (current === undefined) continue;
		if (current === replacements.get(removal.path)) continue;
		if (current !== removal.hash) return yield* changed(removal.path);

		yield* fs.remove(yield* ensureContained(projectRoot, removal.path)).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: removal.path,
						message: "File Remove Failed",
						cause,
					}),
			),
		);
	}
});

const publishWrites = Effect.fn("Apply.publishWrites")(function* ({
	projectRoot,
	publication,
	resuming,
	changed,
}: Publishing) {
	const fs = yield* FileSystem.FileSystem;
	const removed = new Set(publication.removals.map((removal) => removal.path));
	for (const write of publication.writes) {
		const hash = publication.imported ? addonHash : currentHash;
		const current = yield* hash(projectRoot, write.path);
		const source = yield* staged(projectRoot, write.staged);
		if (source === undefined) {
			if (current !== write.after) return yield* changed(write.path);
			continue;
		}

		if (resuming && (yield* hash(projectRoot, write.staged)) !== write.after)
			return yield* changed(write.staged);

		if (
			current !== write.before &&
			current !== write.after &&
			!(current === undefined && removed.has(write.path))
		)
			return yield* changed(write.path);

		const fullPath = yield* ensureContained(projectRoot, write.path);
		yield* fs.makeDirectory(dirname(fullPath), { recursive: true }).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: write.path,
						message: "Directory Write Failed",
						cause,
					}),
			),
		);

		yield* fs.rename(source, fullPath).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: write.path,
						message: "Atomic File Write Failed",
						cause,
					}),
			),
		);
	}
});

const publishBases = Effect.fn("Apply.publishBases")(function* ({
	projectRoot,
	publication,
	resuming,
	changed,
}: Publishing) {
	const fs = yield* FileSystem.FileSystem;
	const basesDirectory = yield* ensureContained(projectRoot, ".forge/bases");
	yield* fs.makeDirectory(basesDirectory, { recursive: true }).pipe(
		Effect.mapError(
			(cause) =>
				new ForgeError({
					path: ".forge/bases",
					message: "Base Directory Failed",
					cause,
				}),
		),
	);

	for (const base of publication.bases) {
		const source = yield* staged(projectRoot, base.staged);
		const baseRelative = `.forge/bases/${base.hash}`;

		if (
			source !== undefined &&
			resuming &&
			(yield* currentHash(projectRoot, base.staged)) !== base.hash
		)
			return yield* changed(base.staged);

		const storedBase = Effect.result(
			currentHash(projectRoot, baseRelative),
		).pipe(
			Effect.map(
				(stored) => Result.isSuccess(stored) && stored.success === base.hash,
			),
		);

		if (source === undefined) {
			if (yield* storedBase) continue;
			return yield* changed(baseRelative);
		}

		const destination = yield* ensureContained(projectRoot, baseRelative);
		if (yield* storedBase) continue;

		yield* fs.rename(source, destination).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: baseRelative,
						message: "Atomic Base Write Failed",
						cause,
					}),
			),
		);
	}
});

const stateFiles = (publication: Publication) =>
	[
		[
			publication.manifest,
			publication.manifestHash,
			".forge/manifest.json",
			"Atomic Manifest Write Failed",
		],
		[
			publication.lockfile,
			publication.lockfileHash,
			".forge/lock.json",
			"Atomic Lockfile Write Failed",
		],
	] satisfies ReadonlyArray<
		readonly [
			string,
			string,
			string,
			"Atomic Manifest Write Failed" | "Atomic Lockfile Write Failed",
		]
	>;

const checkLiveState = Effect.fn("Apply.checkLiveState")(function* (
	root: string,
	publication: Publication,
	path: string,
) {
	const before = publication.imported?.before;
	if (!before) return;

	const expected =
		path === ".forge/manifest.json" ? before.manifest : before.lockfile;

	if ((yield* addonHash(root, path, "state")) !== expected)
		return yield* addonError(
			path,
			"This file changed after Forge planned the addon. Restore it before retrying.",
		);
});

const publishState = Effect.fn("Apply.publishState")(function* ({
	projectRoot,
	publication,
	resuming,
	changed,
}: Publishing) {
	const fs = yield* FileSystem.FileSystem;
	for (const [stagedPath, expected, path, message] of stateFiles(publication)) {
		const source = yield* staged(projectRoot, stagedPath);
		if (source === undefined) {
			if ((yield* currentHash(projectRoot, path)) !== expected)
				return yield* changed(path);

			continue;
		}

		if (resuming && (yield* currentHash(projectRoot, stagedPath)) !== expected)
			return yield* changed(stagedPath);

		yield* checkLiveState(projectRoot, publication, path);
		yield* fs
			.rename(source, yield* ensureContained(projectRoot, path))
			.pipe(
				Effect.mapError((cause) => new ForgeError({ path, message, cause })),
			);
	}
});

const publishDeclined = Effect.fn("Apply.publishDeclined")(function* ({
	projectRoot,
	publication,
}: Publishing) {
	const fs = yield* FileSystem.FileSystem;
	const declinedDirectory = yield* ensureContained(
		projectRoot,
		".forge/declined",
	);

	const stagedDeclined =
		publication.declined === undefined
			? undefined
			: yield* staged(projectRoot, publication.declined);

	if (publication.declined !== undefined && stagedDeclined === undefined)
		return yield* pathExists(declinedDirectory, ".forge/declined");

	return yield* fs
		.remove(declinedDirectory, { recursive: true, force: true })
		.pipe(
			Effect.andThen(
				stagedDeclined === undefined
					? Effect.void
					: fs.rename(stagedDeclined, declinedDirectory),
			),
			Effect.as(true),
			Effect.orElseSucceed(() => false),
		);
});

const pruneEmptyParents = Effect.fn("Apply.pruneEmptyParents")(function* (
	projectRoot: string,
	paths: ReadonlyArray<string>,
) {
	const fs = yield* FileSystem.FileSystem;
	const rootPath = resolve(projectRoot);
	const realRoot = yield* fs
		.realPath(rootPath)
		.pipe(Effect.orElseSucceed(() => null));

	for (const path of realRoot === null ? [] : paths) {
		let directory = dirname(resolve(projectRoot, path));
		while (
			directory !== rootPath &&
			directory.startsWith(`${rootPath}${sep}`)
		) {
			const realDirectory = yield* fs
				.realPath(directory)
				.pipe(Effect.orElseSucceed(() => null));

			if (
				realDirectory === null ||
				!realDirectory.startsWith(`${realRoot}${sep}`)
			)
				break;

			const removed = yield* Effect.tryPromise(() => rmdir(directory)).pipe(
				Effect.as(true),
				Effect.orElseSucceed(() => false),
			);

			if (!removed) break;

			directory = dirname(directory);
		}
	}
});

export const publish = Effect.fn("Apply.publish")(function* (
	projectRoot: string,
	publication: Publication,
	command: ReadonlyArray<string> | undefined,
	resuming: boolean,
) {
	const fs = yield* FileSystem.FileSystem;
	const publishing: Publishing = {
		projectRoot,
		publication,
		resuming,
		changed: (path) =>
			new ForgeError({
				path,
				message: `${path} changed after ${
					command === undefined
						? "the last Forge command"
						: commandLabel(command)
				} stopped, so Forge can't finish it safely. Put that file back, or restore this project from version control and delete .forge/state.json.`,
			}),
	};

	if (publication.imported && resuming)
		for (const [stagedPath, expected, path] of stateFiles(publication)) {
			yield* addonFile(projectRoot, path, "state");
			const pending = yield* addonFile(projectRoot, stagedPath, "state");
			if (pending) yield* checkLiveState(projectRoot, publication, path);
			if (
				(yield* currentHash(projectRoot, pending ? stagedPath : path)) !==
				expected
			)
				return yield* publishing.changed(path);
		}

	yield* publishMoves(publishing);
	yield* publishRemovals(publishing);
	yield* publishWrites(publishing);
	if (!publication.imported) yield* publishBases(publishing);
	yield* publishState(publishing);

	const reportsSaved = publication.imported
		? false
		: yield* publishDeclined(publishing);

	if (!publication.imported)
		yield* pruneEmptyParents(
			projectRoot,
			publication.removals.map((removal) => removal.path),
		);

	yield* fs
		.remove(yield* ensureContained(projectRoot, ".forge/state.json"))
		.pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: ".forge/state.json",
						message: "Atomic State Publish Failed",
						cause,
					}),
			),
		);

	return reportsSaved;
});

export const finishPublication = Effect.fn("Apply.finishPublication")(
	function* (
		projectRoot: string,
		publication: Publication,
		lockfile: Lockfile,
	) {
		const fs = yield* FileSystem.FileSystem;

		if (!publication.imported)
			yield* State.garbageCollectBases(projectRoot, lockfile).pipe(
				Effect.catchTag("ForgeError", () => Effect.void),
			);

		yield* fs
			.remove(yield* ensureContained(projectRoot, publication.staging), {
				recursive: true,
			})
			.pipe(Effect.ignore);
	},
);

export function sameCommand(
	recorded: ReadonlyArray<string> | undefined,
	running: ReadonlyArray<string> | undefined,
) {
	return (
		recorded !== undefined &&
		running !== undefined &&
		recorded.length === running.length &&
		recorded.every((token, index) => token === running[index])
	);
}

export const rollForward = Effect.fn("Apply.rollForward")(function* (
	projectRoot: string,
	publication: Publication,
	command: ReadonlyArray<string> | undefined,
) {
	const stagingRoot = yield* ensureContained(projectRoot, ".forge");
	const staging = yield* ensureContained(projectRoot, publication.staging);
	if (
		dirname(staging) !== stagingRoot ||
		!basename(staging).startsWith(".staging-")
	)
		return yield* new CommandInterrupted({
			filePath: join(projectRoot, ".forge/state.json"),
		});

	const reportsSaved = yield* Effect.uninterruptible(
		publish(projectRoot, publication, command, true).pipe(
			Effect.tap(() =>
				State.readLockfile(projectRoot).pipe(
					Effect.flatMap((lockfile) =>
						finishPublication(projectRoot, publication, lockfile),
					),
				),
			),
		),
	);

	yield* State.clearStaging(projectRoot);
	return reportResult(
		publication.report,
		reportsSaved,
		publishedChanges(publication),
	);
});

export const recoverInterruptedRun = Effect.fn("Apply.recoverInterruptedRun")(
	function* (
		projectRoot: string,
		command: ReadonlyArray<string> | undefined,
		target: string,
	) {
		const journal = yield* State.readStateBundle(projectRoot);
		if (journal === undefined) {
			yield* State.clearStaging(projectRoot);
			return undefined;
		}

		const publication = journal.publication;
		if (
			publication === undefined ||
			!sameCommand(journal.command, command) ||
			(journal.target !== undefined && journal.target !== target)
		)
			return yield* new CommandInterrupted({
				filePath: join(projectRoot, ".forge/state.json"),
				...(journal.command === undefined || publication === undefined
					? {}
					: { interruptedCommand: journal.command }),
			});

		return yield* rollForward(projectRoot, publication, command);
	},
);

const recheck = Effect.fn("Apply.recheck")(function* (
	projectRoot: string,
	guards: ReadonlyArray<Guard>,
) {
	for (const guard of guards) {
		const hash = yield* currentHash(projectRoot, guard.path);
		const expected =
			guard.expected._tag === "Present" ? guard.expected.file.hash : undefined;

		if (hash === expected || (guard.goneIsFine && hash === undefined)) continue;

		return yield* refused(guard.refusal);
	}
});

const stagingDirectory = Effect.fn("Apply.stagingDirectory")(function* (
	projectRoot: string,
) {
	const fs = yield* FileSystem.FileSystem;
	const stagingRootRelative = ".forge";
	const stagingRoot = yield* ensureContained(projectRoot, stagingRootRelative);
	const failed = (cause: unknown) =>
		new ForgeError({
			path: stagingRootRelative,
			message: "Staging Directory Failed",
			cause,
		});

	yield* fs
		.makeDirectory(stagingRoot, { recursive: true })
		.pipe(Effect.mapError(failed));

	const directory = yield* fs
		.makeTempDirectory({
			directory: stagingRoot,
			prefix: `.staging-${process.pid}-`,
		})
		.pipe(Effect.mapError(failed));

	const relativeDirectory = relative(resolve(projectRoot), directory);
	yield* ensureContained(projectRoot, relativeDirectory);
	return { directory, relativeDirectory };
});

const stageWrite = Effect.fn("Apply.stageWrite")(function* (
	projectRoot: string,
	stagingRelative: string,
	relativePath: string,
	content: string,
) {
	const fs = yield* FileSystem.FileSystem;
	const stagedRelative = `${stagingRelative}/${relativePath}`;
	const stagedPath = yield* ensureContained(projectRoot, stagedRelative);
	yield* fs.makeDirectory(dirname(stagedPath), { recursive: true }).pipe(
		Effect.mapError(
			(cause) =>
				new ForgeError({
					path: stagedRelative,
					message: "Staged Directory Write Failed",
					cause,
				}),
		),
	);

	yield* fs.writeFileString(stagedPath, content).pipe(
		Effect.mapError(
			(cause) =>
				new ForgeError({
					path: stagedRelative,
					message: "Staged File Write Failed",
					cause,
				}),
		),
	);

	return {
		path: stagedPath,
		relative: relative(resolve(projectRoot), stagedPath),
	};
});

const approvedHash = (
	transaction: Transaction,
	projectRoot: string,
	path: string,
) => {
	const approval = transaction.approvals.get(path);
	if (approval === undefined) return currentHash(projectRoot, path);

	return approval._tag === "Hash"
		? Effect.succeed(approval.hash)
		: Effect.fail(approval.error);
};

const stageFiles = Effect.fn("Apply.stageFiles")(function* (
	projectRoot: string,
	staging: string,
	transaction: Transaction,
) {
	const writes: Array<Publication["writes"][number]> = [];
	for (const write of transaction.writes) {
		const before = yield* approvedHash(transaction, projectRoot, write.path);
		const staged = yield* stageWrite(
			projectRoot,
			staging,
			`files/${write.path}`,
			write.bom ? `${BYTE_ORDER_MARK}${write.content}` : write.content,
		);

		writes.push({
			path: transaction.relocate(write.path),
			staged: staged.relative,
			...(before === undefined ? {} : { before }),
			after: yield* hashContent(
				!transaction.imported && write.content.startsWith(BYTE_ORDER_MARK)
					? write.content.slice(BYTE_ORDER_MARK.length)
					: write.content,
			),
		});
	}

	const bases: Array<Publication["bases"][number]> = [];
	for (const [hash, content] of transaction.bases)
		bases.push({
			hash,
			staged: (yield* stageWrite(
				projectRoot,
				staging,
				`bases/${hash}`,
				content,
			)).relative,
		});

	for (const change of transaction.declined)
		yield* stageWrite(
			projectRoot,
			staging,
			`declined/${change.path}.diff`,
			change.diff,
		);

	const removals: Array<Publication["removals"][number]> = [];
	for (const source of transaction.removals) {
		const hash = yield* approvedHash(transaction, projectRoot, source);
		removals.push({
			path: transaction.relocate(source),
			...(hash === undefined ? {} : { hash }),
		});
	}

	return { writes, bases, removals };
});

export function stagedDeclinedPath(staging: string) {
	return `${staging}/declined`;
}

const stageRetainedReports = Effect.fn("Apply.stageRetainedReports")(
	function* (
		projectRoot: string,
		staging: string,
		settled: ReadonlySet<string> | undefined,
	) {
		if (!settled) return false;

		const fs = yield* FileSystem.FileSystem;
		const root = ".forge/declined";
		if (!(yield* pathExists(yield* ensureContained(projectRoot, root), root)))
			return false;

		const pending = [""];

		let retained = false;
		for (const prefix of pending) {
			const directory = yield* ensureContained(
				projectRoot,
				`${root}/${prefix}`,
			);

			const entries = yield* fs.readDirectoryEntries(directory);
			for (const entry of entries) {
				const name = prefix + entry.name;
				if (entry.type === "Directory") {
					pending.push(`${name}/`);
					continue;
				}

				if (entry.type !== "File")
					return yield* new ForgeError({
						path: `${root}/${name}`,
						message: `Unexpected Declined Report Type: ${entry.type}`,
					});

				if (name.endsWith(".diff") && settled.has(name.slice(0, -5))) continue;

				const source = yield* ensureContained(projectRoot, `${root}/${name}`);
				const destination = yield* ensureContained(
					projectRoot,
					`${stagedDeclinedPath(staging)}/${name}`,
				);

				yield* fs.makeDirectory(dirname(destination), { recursive: true });
				yield* fs.copyFile(source, destination);
				retained = true;
			}
		}

		return retained;
	},
	Effect.catchTag("PlatformError", (cause) =>
		Effect.fail(
			new ForgeError({
				path: ".forge/declined",
				message: "Declined Report Staging Failed",
				cause,
			}),
		),
	),
);

const stagePublication = Effect.fn("Apply.stagePublication")(function* (
	projectRoot: string,
	staging: string,
	transaction: Transaction,
) {
	const { writes, bases, removals } = yield* stageFiles(
		projectRoot,
		staging,
		transaction,
	);

	const manifest = formatJson(encodeManifest(transaction.manifest), {
		compact: false,
	});

	const lockfile = formatJson(encodeLockfile(transaction.lockfile), {
		compact: false,
	});

	const retained = yield* stageRetainedReports(
		projectRoot,
		staging,
		transaction.settledReports,
	);

	const publication: Publication = {
		...(transaction.imported ? { imported: transaction.imported } : {}),
		staging,
		moves: transaction.moves.map(({ from, to, moduleId }) => ({
			from,
			to,
			moduleId,
		})),
		removals,
		writes,
		bases,
		manifest: (yield* stageWrite(
			projectRoot,
			staging,
			"state/manifest.json",
			manifest,
		)).relative,
		manifestHash: yield* hashContent(manifest),
		lockfile: (yield* stageWrite(
			projectRoot,
			staging,
			"state/lock.json",
			lockfile,
		)).relative,
		lockfileHash: yield* hashContent(lockfile),
		...(!retained && transaction.declined.length === 0
			? {}
			: { declined: stagedDeclinedPath(staging) }),
		...(transaction.followUp === undefined
			? {}
			: { followUp: transaction.followUp }),
		report: transaction.report,
	};

	yield* ensureContained(projectRoot, ".forge/declined");

	if (publication.declined !== undefined)
		yield* ensureContained(projectRoot, publication.declined);

	return publication;
});

const journalAndPublish = Effect.fn("Apply.journalAndPublish")(function* (
	projectRoot: string,
	stagedJournal: string,
	publication: Publication,
	command: ReadonlyArray<string> | undefined,
) {
	const fs = yield* FileSystem.FileSystem;
	const journalPath = yield* ensureContained(projectRoot, ".forge/state.json");
	yield* fs.rename(stagedJournal, journalPath).pipe(
		Effect.mapError(
			(cause) =>
				new ForgeError({
					path: ".forge/state.json",
					message: "Atomic State Backup Failed",
					cause,
				}),
		),
	);

	return yield* publish(projectRoot, publication, command, false);
});

export const commit = Effect.fn("Apply.commit")(function* (
	projectRoot: string,
	transaction: Transaction,
) {
	const fs = yield* FileSystem.FileSystem;
	const { directory, relativeDirectory } = yield* stagingDirectory(projectRoot);
	const command = transaction.previousState.command;
	const reportsSaved = yield* Effect.gen(function* () {
		const publication = yield* stagePublication(
			projectRoot,
			relativeDirectory,
			transaction,
		);

		const stagedJournal = yield* stageWrite(
			projectRoot,
			relativeDirectory,
			"state/previous-state.json",
			formatJson(
				encodeStateBundle({ ...transaction.previousState, publication }),
				{ compact: false },
			),
		).pipe(Effect.map((staged) => staged.path));

		yield* validateExistingBases(
			projectRoot,
			transaction.bases,
			transaction.previousBaseHashes,
		);

		yield* recheck(projectRoot, transaction.guards);

		if (transaction.imported) {
			for (const [, , path] of stateFiles(publication))
				yield* checkLiveState(projectRoot, publication, path);

			for (const [path, approval] of transaction.approvals)
				if (
					approval._tag !== "Hash" ||
					(yield* addonHash(projectRoot, path)) !== approval.hash
				)
					return yield* addonError(
						path,
						"This file changed before Forge could finish.",
					);
		}

		const saved = yield* Effect.uninterruptible(
			journalAndPublish(projectRoot, stagedJournal, publication, command),
		);

		yield* finishPublication(projectRoot, publication, transaction.lockfile);
		return saved;
	}).pipe(
		Effect.onError(() =>
			pathExists(
				join(projectRoot, ".forge/state.json"),
				".forge/state.json",
			).pipe(
				Effect.flatMap((journaled) =>
					journaled
						? Effect.void
						: fs.remove(directory, { recursive: true }).pipe(Effect.ignore),
				),
				Effect.ignore,
			),
		),
	);

	return reportResult(transaction.report, reportsSaved, transaction.applied);
});
