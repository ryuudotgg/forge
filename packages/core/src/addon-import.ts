import { join, posix } from "node:path";
import { Effect } from "effect";
import { addonRoot, decodeAddon, type ImportRecord } from "./addon-descriptor";
import {
	addonError,
	addonFile,
	addonHash,
	installedAddons,
	readAddon,
	snapshotPath,
} from "./addon-files";
import { readNpmAddon } from "./addon-npm";
import { hashContent } from "./apply/disk";
import { commit } from "./apply/publish";
import type { Approval, StagedWrite, Transaction } from "./apply/transaction";
import { compareCliVersions } from "./cli-version";
import { CommandInterrupted } from "./errors";
import { State } from "./state";
import type { Lockfile, Manifest, StateBundle } from "./state-format";

type Addon = Effect.Success<ReturnType<typeof readAddon>>;

export type AddonRequest =
	| {
			readonly action: "add";
			readonly from: string;
			readonly replace: boolean;
			readonly sha256?: string;
	  }
	| { readonly action: "remove"; readonly name: string };

function describe(addon: Addon) {
	return {
		...addon.record,
		outputs: addon.files.map((file) => file.path).sort(),
	};
}

export type AddonDetails = ReturnType<typeof describe> & {
	readonly descriptor?: string;
	readonly previous?: ImportRecord;
	readonly added?: readonly string[];
	readonly edited?: readonly string[];
};

function resolveAddon(root: string, source: string) {
	return source.startsWith("npm:")
		? readNpmAddon(source)
		: readAddon(root, source);
}

function replacementIssue(previous: ImportRecord, next: ImportRecord) {
	if (previous.origin !== next.origin)
		return addonError(
			next.name,
			"Remove the installed addon before changing its source.",
		);

	if (
		next.origin === "npm" &&
		previous.sha256 !== next.sha256 &&
		compareCliVersions(next.version, previous.version) !== 1
	)
		return addonError(next.name, "Choose a newer version of this npm addon.");

	return undefined;
}

export const inspectAddons = Effect.fn("Addon.inspect")(function* (
	root: string,
	manifest: Manifest,
) {
	const installed = yield* installedAddons(root, manifest.imports ?? []);
	for (const addon of installed)
		for (const { path } of addon.files) yield* addonFile(root, path);

	return installed.map(describe);
});

function ownedFiles(addon: Addon | undefined) {
	const files = new Map<string, string>();
	if (addon) {
		for (const { path, content } of addon.files) files.set(path, content);
		files.set(snapshotPath(addon.record), addon.raw);
	}

	return files;
}

export function ownerConflict(
	records: readonly ImportRecord[],
	paths: Iterable<string>,
) {
	const roots = records.flatMap((record) => [
		addonRoot(record.name),
		snapshotPath(record),
	]);

	for (const path of paths) {
		const normalized = posix
			.normalize(path.replaceAll("\\", "/"))
			.toLowerCase();

		if (
			roots.some(
				(root) =>
					normalized === root ||
					normalized.startsWith(`${root}/`) ||
					root.startsWith(`${normalized}/`),
			)
		)
			return addonError(path, "A Forge addon already owns this path.");
	}

	return undefined;
}

const planFiles = Effect.fn("Addon.planFiles")(function* (
	root: string,
	previous: Addon | undefined,
	next: Addon | undefined,
) {
	const before = ownedFiles(previous);
	const after = ownedFiles(next);
	const writes: StagedWrite[] = [];
	const removals: string[] = [];
	const approvals = new Map<string, Approval>();
	for (const path of new Set([...before.keys(), ...after.keys()])) {
		const current = yield* addonHash(root, path);
		const old = before.get(path);
		const content = after.get(path);

		if (
			previous &&
			next &&
			previous.record.sha256 !== next.record.sha256 &&
			old !== undefined &&
			current === undefined
		)
			return yield* addonError(
				path,
				"Restore this missing file before replacing the addon.",
			);

		if (current !== undefined && old === undefined)
			return yield* addonError(
				path,
				"This file already exists. Forge won't take ownership of it.",
			);

		if (
			current !== undefined &&
			old !== undefined &&
			current !== (yield* hashContent(old))
		)
			return yield* addonError(
				path,
				"This file has changed. Restore it before replacing or removing this addon.",
			);

		approvals.set(path, { _tag: "Hash", hash: current });

		if (content === undefined) {
			if (current !== undefined) removals.push(path);
		} else if (content !== old || current === undefined)
			writes.push({ path, content, bom: false });
	}

	return { writes, removals, approvals };
});

function checkOwners(records: readonly ImportRecord[], lock: Lockfile) {
	return ownerConflict(
		records,
		Object.values(lock.artifacts).map((artifact) => artifact.path),
	);
}

export const planAddon = Effect.fn("Addon.plan")(function* (
	root: string,
	request: AddonRequest,
	cliVersion: string,
) {
	const journal = yield* State.readStateBundle(root);
	if (journal)
		return yield* new CommandInterrupted({
			filePath: ".forge/state.json",
			...(journal.publication && journal.command
				? { interruptedCommand: journal.command }
				: {}),
		});

	const manifestHash = yield* addonHash(root, ".forge/manifest.json", "state");
	const lockfileHash = yield* addonHash(root, ".forge/lock.json", "state");

	const manifest = yield* State.readManifest(root);
	yield* State.refuseOlderCli(root, manifest);
	const lockfile = yield* State.readLockfile(root);
	if (
		manifest.adoption ||
		lockfile.adoptionHash ||
		!Object.keys(manifest.config).length
	)
		return yield* addonError(
			".forge/manifest.json",
			"Import addons only in projects created by Forge.",
		);

	if (!manifestHash || !lockfileHash)
		return yield* addonError(
			".forge",
			"Restore the project manifest and lockfile before importing addons.",
		);

	const { imports: records = [], ...base } = manifest;
	const installed = yield* installedAddons(root, records);
	const next =
		request.action === "add"
			? yield* resolveAddon(root, request.from)
			: undefined;

	const name = request.action === "remove" ? request.name : next?.record.name;
	const previous = installed.find((addon) => addon.record.name === name);
	const addon = next ?? previous;
	if (!addon)
		return yield* addonError(String(name), "This addon isn't installed.");

	if (
		previous &&
		next &&
		previous.record.sha256 !== next.record.sha256 &&
		request.action === "add" &&
		!request.replace
	)
		return yield* addonError(
			addon.record.name,
			"Use --replace to confirm a different descriptor.",
		);

	if (request.action === "add" && request.replace && !previous)
		return yield* addonError(
			addon.record.name,
			"Only use --replace for an installed addon.",
		);

	if (previous && next) {
		const issue = replacementIssue(previous.record, next.record);
		if (issue) return yield* issue;
	}

	const imports = records.filter((record) => record.name !== name);
	if (next) imports.push(next.record);

	const conflict = checkOwners(
		next ? [...records, next.record] : records,
		lockfile,
	);

	if (conflict) return yield* conflict;

	const files = yield* planFiles(root, previous, next);
	const outputs = (path: string) => path.startsWith("tooling/addons/");
	const changes = {
		written: files.writes
			.map((file) => file.path)
			.filter(outputs)
			.sort(),
		removed: files.removals.filter(outputs).sort(),
		moved: [],
	};

	const apply = Effect.fn("Addon.apply")(function* (
		command: readonly string[],
	) {
		if (
			next?.record.origin === "npm" &&
			(request.action !== "add" || request.sha256 !== next.record.sha256)
		)
			return yield* addonError(
				next.record.name,
				"Confirm the reviewed npm descriptor with --sha256.",
			);

		if (!files.writes.length && !files.removals.length) return;

		const transaction: Transaction = {
			...files,
			imported: {
				before: { manifest: manifestHash, lockfile: lockfileHash },
				previous: previous?.raw ?? null,
				next: next?.raw ?? null,
			},
			moves: [],
			guards: [],
			relocate: (path) => path,
			manifest: { ...base, cliVersion, ...(imports.length ? { imports } : {}) },
			lockfile,
			bases: new Map(),
			previousBaseHashes: new Set(),
			previousState: {
				manifest: { ...manifest, imports: records },
				lockfile,
				command,
			},
			report: {
				released: [],
				retained: [],
				dropped: [],
				mergedByLine: [],
				declined: [],
			},
			declined: [],
			applied: changes,
			followUp: undefined,
		};

		yield* commit(root, transaction);
	});

	const details: AddonDetails = describe(addon);
	const descriptor = next?.record.origin === "npm" ? next.raw : undefined;
	if (!previous || !next || previous.record.sha256 === next.record.sha256)
		return { details, changes, apply, descriptor };

	const existing = new Set(previous.files.map((file) => file.path));
	return {
		descriptor,
		details: {
			...details,
			previous: previous.record,
			added: changes.written.filter((path) => !existing.has(path)),
			edited: changes.written.filter((path) => existing.has(path)),
		},
		changes,
		apply,
	};
});

export const checkAddonRecovery = Effect.fn("Addon.checkRecovery")(function* (
	root: string,
	journal: StateBundle,
	command: readonly string[],
) {
	const publication = journal.publication;
	const saved = publication?.imported;
	const adding = command[0] === "add" && command[1] === "--from";
	const removing = command[0] === "remove" && command[1]?.startsWith("@");
	if (!adding && !removing && !saved) return;

	const path = ".forge/state.json";
	const interrupted = new CommandInterrupted({ filePath: path });
	if (
		!publication ||
		!saved ||
		!journal.manifest.imports ||
		(!adding && !removing)
	)
		return yield* interrupted;

	const {
		staging,
		manifest,
		lockfile,
		writes,
		removals,
		moves,
		bases,
		declined,
	} = publication;

	if (
		!/^\.forge[/\\]\.staging-\d+-[\w-]+$/.test(staging) ||
		manifest !== join(staging, "state/manifest.json") ||
		lockfile !== join(staging, "state/lock.json") ||
		moves.length ||
		bases.length ||
		declined !== undefined
	)
		return yield* interrupted;

	const npm = adding && command[2]?.startsWith("npm:");
	const decode = (
		raw: string | null,
		origin: ImportRecord["origin"] = "local",
	) =>
		raw === null
			? Effect.undefined
			: decodeAddon(new TextEncoder().encode(raw), path, origin);

	const previous = yield* decode(saved.previous);
	const next = yield* decode(saved.next, npm ? "npm" : "local");
	const addon = next ?? previous;
	if (!addon) return yield* interrupted;

	const name = addon.record.name;
	const record = journal.manifest.imports.find((item) => item.name === name);
	if (
		((npm || record?.origin === "npm") && !saved.before) ||
		(npm && command[2] !== `npm:${name}@${next?.record.version}`) ||
		(record && next && replacementIssue(record, next.record)) ||
		(previous && previous.record.name !== name) ||
		previous?.record.version !== record?.version ||
		previous?.record.sha256 !== record?.sha256 ||
		(adding &&
			(!next ||
				command[3] !== "--sha256" ||
				command[4] !== next.record.sha256 ||
				(previous &&
					record?.sha256 !== next.record.sha256 &&
					!command.includes("--replace")))) ||
		(removing && (next || command[1] !== name))
	)
		return yield* interrupted;

	const before = ownedFiles(previous);
	const after = ownedFiles(next);
	const pending = new Set<string>();
	for (const write of writes) {
		const content = after.get(write.path);
		if (
			content === undefined ||
			write.staged !== join(staging, "files", write.path) ||
			write.after !== (yield* hashContent(content)) ||
			pending.has(write.path)
		)
			return yield* interrupted;

		const old = before.get(write.path);
		if (
			write.before !== undefined &&
			(old === undefined || write.before !== (yield* hashContent(old)))
		)
			return yield* interrupted;

		const staged = yield* addonHash(root, write.staged);
		const current = yield* addonHash(root, write.path);
		if (
			staged === undefined
				? current !== write.after
				: staged !== write.after || current !== write.before
		)
			return yield* interrupted;

		pending.add(write.path);
	}

	const obsolete = new Set(
		[...before.keys()].filter((file) => !after.has(file)),
	);

	for (const removal of removals) {
		const old = before.get(removal.path);
		if (
			old === undefined ||
			!obsolete.delete(removal.path) ||
			removal.hash !== (yield* hashContent(old))
		)
			return yield* interrupted;

		const current = yield* addonHash(root, removal.path);
		if (current !== undefined && current !== removal.hash)
			return yield* interrupted;
	}

	for (const file of obsolete)
		if ((yield* addonFile(root, file)) !== undefined) return yield* interrupted;

	for (const [file, content] of after)
		if (
			!pending.has(file) &&
			(yield* addonHash(root, file)) !== (yield* hashContent(content))
		)
			return yield* interrupted;

	return describe(next ?? { ...addon, record: record ?? addon.record });
});
