import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export type PackageManagerId = "pnpm" | "npm" | "yarn" | "bun";

export type SnapshotMode = "pinned" | "strict" | "floating";

export interface PackageManagerPins {
	readonly lockfile: string;
	readonly resolve: ReadonlyArray<string>;
	readonly frozen: ReadonlyArray<string>;
	readonly installCommands: ReadonlyArray<string>;
	readonly mutatingCommands: ReadonlyArray<string>;
	readonly unfrozenFlags: ReadonlyArray<string>;
	readonly frozenFlags: ReadonlyArray<string>;
}

export const packageManagerPins: Record<PackageManagerId, PackageManagerPins> =
	{
		pnpm: {
			lockfile: "pnpm-lock.yaml",
			resolve: ["install", "--lockfile-only", "--no-frozen-lockfile"],
			frozen: ["install", "--frozen-lockfile"],
			installCommands: ["install", "i"],
			mutatingCommands: ["add", "remove", "rm", "uninstall", "update", "up"],
			unfrozenFlags: ["--no-frozen-lockfile"],
			frozenFlags: ["--frozen-lockfile", "--lockfile-only"],
		},
		npm: {
			lockfile: "package-lock.json",
			resolve: ["install", "--package-lock-only", "--ignore-scripts"],
			frozen: ["ci"],
			installCommands: ["install", "i"],
			mutatingCommands: ["uninstall", "remove", "rm", "update", "up"],
			unfrozenFlags: [],
			frozenFlags: ["--package-lock-only"],
		},
		yarn: {
			lockfile: "yarn.lock",
			resolve: ["install", "--mode=update-lockfile", "--no-immutable"],
			frozen: ["install", "--immutable"],
			installCommands: ["install"],
			mutatingCommands: ["add", "remove", "up", "upgrade"],
			unfrozenFlags: ["--no-immutable"],
			frozenFlags: ["--immutable", "--mode=update-lockfile"],
		},
		bun: {
			lockfile: "bun.lock",
			resolve: ["install", "--lockfile-only"],
			frozen: ["install", "--frozen-lockfile"],
			installCommands: ["install", "i"],
			mutatingCommands: ["add", "remove", "rm", "update"],
			unfrozenFlags: [],
			frozenFlags: ["--frozen-lockfile", "--lockfile-only"],
		},
	};

export type PackageManagerCall =
	| { readonly kind: "install"; readonly flags: ReadonlyArray<string> }
	| { readonly kind: "mutate" }
	| { readonly kind: "other" };

export function isPackageManagerId(value: unknown): value is PackageManagerId {
	return (
		value === "pnpm" || value === "npm" || value === "yarn" || value === "bun"
	);
}

export function isSnapshotMode(value: unknown): value is SnapshotMode {
	return value === "pinned" || value === "strict" || value === "floating";
}

export function classifyCall(
	pm: PackageManagerId,
	args: ReadonlyArray<string>,
): PackageManagerCall {
	const pins = packageManagerPins[pm];
	const [command, ...rest] = args;
	if (command === undefined)
		return pm === "yarn" ? { kind: "install", flags: [] } : { kind: "other" };

	if (pins.mutatingCommands.includes(command)) return { kind: "mutate" };
	if (!pins.installCommands.includes(command)) return { kind: "other" };
	if (rest.some((arg) => !arg.startsWith("-"))) return { kind: "mutate" };
	if (rest.some((arg) => pins.frozenFlags.includes(arg)))
		return { kind: "other" };

	return {
		kind: "install",
		flags: rest.filter((arg) => !pins.unfrozenFlags.includes(arg)),
	};
}

const caseSlugLimit = 120;
export function caseKeyOf(testPath: string, testName: string) {
	const file = testPath
		.split("/")
		.at(-1)
		?.replace(/\.(smoke\.)?test\.ts$/, "");

	if (!file) throw new Error(`Unnamed Smoke File: ${testPath}`);

	const slug = testName
		.split(" > ")
		.slice(1)
		.join(" ")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, caseSlugLimit)
		.replace(/-+$/, "");

	if (!slug) throw new Error(`Unnamed Smoke Case: ${testName}`);

	return `${file}/${slug}`;
}

export function snapshotPathOf(
	caseKey: string,
	ordinal: number,
	pm: PackageManagerId,
) {
	const install = ordinal > 1 ? `.${ordinal}` : "";
	return `${caseKey}${install}.${packageManagerPins[pm].lockfile}`;
}

const snapshotPathPattern =
	/^[a-z0-9-]+\/[a-z0-9-]+(?:\.[2-9]|\.[1-9][0-9]+)?\.(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lock)$/;

export function lockfileOfSnapshotPath(path: string) {
	return snapshotPathPattern.exec(path)?.[1];
}

const linesNotMatching =
	(line: RegExp, allowed: RegExp) =>
	(contents: string): string[] =>
		[...contents.matchAll(line)]
			.map((match) => match[0])
			.filter((entry) => !allowed.test(entry))
			.map((entry) => entry.trim());

function untrustedNpm(contents: string): string[] {
	const parsed: unknown = JSON.parse(contents);
	if (
		typeof parsed !== "object" ||
		parsed === null ||
		!("packages" in parsed) ||
		typeof parsed.packages !== "object" ||
		parsed.packages === null
	)
		return ["package-lock.json without packages"];

	return Object.entries(parsed.packages).flatMap(([path, entry]) => {
		if (typeof entry !== "object" || entry === null) return [path];
		if (!("resolved" in entry)) return [];

		const resolved = entry.resolved;
		const link = "link" in entry && entry.link === true;
		const trusted =
			typeof resolved === "string" &&
			(link
				? !resolved.includes(":") && !resolved.startsWith("/")
				: resolved.startsWith("https://registry.npmjs.org/"));

		return trusted ? [] : [`${path}: ${String(resolved)}`];
	});
}

const untrustedReaders: Record<string, (contents: string) => string[]> = {
	"pnpm-lock.yaml": linesNotMatching(
		/^.*(?:resolution:|tarball:).*$/gm,
		/^\s+resolution: \{integrity: sha512-[A-Za-z0-9+/=]+\}$/,
	),
	"package-lock.json": untrustedNpm,
	"yarn.lock": linesNotMatching(
		/^\s+resolution: .*$/gm,
		/^\s+resolution: "(?:@[^@/"]+\/)?[^@"]+@(?:npm:[^":]+|workspace:[^":]*|patch:(?:@[^@/"]+\/)?[^@"]+@npm%3A[^"#]+#optional!builtin<compat\/[a-z-]+>::version=[^"&]+&hash=[a-f0-9]+)"$/,
	),
	"bun.lock": (contents) =>
		linesNotMatching(
			/^\s+"[^"]+": \[.*$/gm,
			/^\s+"[^"]+": \["(?:(?:@[^@/"]+\/)?[^@"]+@[^":]+", ""|(?:@[^@/"]+\/)?[^@"]+@workspace:[^"]*"\])/,
		)(contents.split(/^ {2}"packages": \{$/m)[1] ?? ""),
};

export function untrustedResolutions(lockfile: string, contents: string) {
	const read = untrustedReaders[lockfile];
	if (!read) throw new Error(`Unknown Lockfile: ${lockfile}`);
	return read(contents);
}

export interface InstallRecord {
	readonly case: string;
	readonly install: number;
	readonly pm: PackageManagerId;
	readonly mode: SnapshotMode;
	readonly snapshot: string;
	readonly sha256: string | null;
	readonly moved: boolean;
	readonly status: number;
}

interface ShimEnvironment {
	readonly mode: SnapshotMode;
	readonly caseKey: string;
	readonly snapshotRoot: string;
	readonly stateRoot: string;
	readonly outRoot: string;
}

interface CaseState {
	readonly ordinal: number;
	readonly previous?: { readonly snapshot: string; readonly sha256: string };
}

interface InstallOutcome {
	readonly status: number;
	readonly moved: boolean;
	readonly snapshot: string;
}

function requiredEnv(name: string) {
	const value = process.env[name];
	if (!value) throw new Error(`Missing Install Snapshot Variable: ${name}`);
	return value;
}

function shimEnvironment(): ShimEnvironment {
	const mode = requiredEnv("FORGE_SMOKE_SNAPSHOT");
	if (!isSnapshotMode(mode))
		throw new Error(`Unknown Install Snapshot Mode: ${mode}`);

	return {
		mode,
		caseKey: requiredEnv("FORGE_SMOKE_CASE"),
		snapshotRoot: requiredEnv("FORGE_SMOKE_SNAPSHOT_ROOT"),
		stateRoot: requiredEnv("FORGE_SMOKE_SNAPSHOT_STATE"),
		outRoot: requiredEnv("FORGE_SMOKE_SNAPSHOT_OUT"),
	};
}

function statePath(environment: ShimEnvironment) {
	return join(
		environment.stateRoot,
		"cases",
		`${encodeURIComponent(environment.caseKey)}.json`,
	);
}

function readState(environment: ShimEnvironment): CaseState {
	const path = statePath(environment);
	if (!existsSync(path)) return { ordinal: 0 };

	const state: unknown = JSON.parse(readFileSync(path, "utf-8"));
	if (
		typeof state !== "object" ||
		state === null ||
		!("ordinal" in state) ||
		typeof state.ordinal !== "number"
	)
		throw new Error(`Unreadable Install State: ${path}`);

	const previous =
		"previous" in state &&
		typeof state.previous === "object" &&
		state.previous !== null &&
		"snapshot" in state.previous &&
		typeof state.previous.snapshot === "string" &&
		"sha256" in state.previous &&
		typeof state.previous.sha256 === "string"
			? { snapshot: state.previous.snapshot, sha256: state.previous.sha256 }
			: undefined;

	return { ordinal: state.ordinal, previous };
}

function writeState(environment: ShimEnvironment, state: CaseState) {
	const path = statePath(environment);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, JSON.stringify(state));
}

function readIfPresent(path: string) {
	return existsSync(path) ? readFileSync(path) : undefined;
}

function sha256Of(contents: Buffer | undefined) {
	return contents ? createHash("sha256").update(contents).digest("hex") : null;
}

function writeOut(
	environment: ShimEnvironment,
	path: string,
	lockfile: Buffer,
) {
	const target = join(environment.outRoot, "snapshots", path);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, lockfile);
}

function run(binary: string, args: ReadonlyArray<string>) {
	const result = spawnSync(binary, args, { stdio: "inherit" });
	if (result.error) throw result.error;
	return result.status ?? 1;
}

function installPinned(
	environment: ShimEnvironment,
	pm: PackageManagerId,
	binary: string,
	flags: ReadonlyArray<string>,
	snapshot: string,
	previous: CaseState["previous"],
): InstallOutcome {
	const pins = packageManagerPins[pm];
	const frozen = [...pins.frozen, ...flags];
	const lockfilePath = join(process.cwd(), pins.lockfile);
	const committed = readIfPresent(join(environment.snapshotRoot, snapshot));
	const strict = environment.mode === "strict";
	if (committed) {
		writeFileSync(lockfilePath, committed);
		const status = run(binary, frozen);
		if (status === 0 || strict) return { status, moved: false, snapshot };
	} else if (
		previous &&
		sha256Of(readIfPresent(lockfilePath)) === previous.sha256
	) {
		const status = run(binary, frozen);
		if (status === 0 || strict)
			return { status, moved: false, snapshot: previous.snapshot };
	} else if (strict) {
		console.error(`Missing Install Snapshot: ${snapshot}`);
		return { status: 1, moved: false, snapshot };
	}

	const resolved = run(binary, pins.resolve);
	if (resolved !== 0) return { status: resolved, moved: false, snapshot };

	const lockfile = readIfPresent(lockfilePath);
	if (!lockfile) throw new Error(`Missing Resolved Lockfile: ${lockfilePath}`);

	const status = run(binary, frozen);
	if (committed?.equals(lockfile)) return { status, moved: false, snapshot };
	if (status === 0) writeOut(environment, snapshot, lockfile);

	return { status, moved: status === 0, snapshot };
}

function installFloating(
	environment: ShimEnvironment,
	pm: PackageManagerId,
	binary: string,
	args: ReadonlyArray<string>,
	snapshot: string,
): InstallOutcome {
	const status = run(binary, args);
	const lockfile = readIfPresent(
		join(process.cwd(), packageManagerPins[pm].lockfile),
	);

	if (lockfile) writeOut(environment, snapshot, lockfile);

	return { status, moved: false, snapshot };
}

function shim(pm: PackageManagerId, binary: string, args: string[]) {
	const call = classifyCall(pm, args);
	if (call.kind === "other") return run(binary, args);

	const environment = shimEnvironment();
	if (call.kind === "mutate") {
		if (environment.mode === "floating") return run(binary, args);

		throw new Error(
			`Unpinned Install: ${pm} ${args.join(" ")} changes dependencies outside the snapshot (${environment.caseKey})`,
		);
	}

	const state = readState(environment);
	const ordinal = state.ordinal + 1;
	const own = snapshotPathOf(environment.caseKey, ordinal, pm);

	const outcome = ((): InstallOutcome => {
		try {
			return environment.mode === "floating"
				? installFloating(environment, pm, binary, args, own)
				: installPinned(
						environment,
						pm,
						binary,
						call.flags,
						own,
						state.previous,
					);
		} catch (error) {
			console.error(error);
			return { status: 1, moved: false, snapshot: own };
		}
	})();

	const sha256 = (() => {
		try {
			return sha256Of(
				readIfPresent(join(process.cwd(), packageManagerPins[pm].lockfile)),
			);
		} catch {
			return null;
		}
	})();

	writeState(environment, {
		ordinal,
		previous:
			outcome.status === 0 && sha256
				? { snapshot: outcome.snapshot, sha256 }
				: undefined,
	});

	const record: InstallRecord = {
		case: environment.caseKey,
		install: ordinal,
		pm,
		mode: environment.mode,
		snapshot: outcome.snapshot,
		sha256,
		moved: outcome.moved,
		status: outcome.status,
	};

	mkdirSync(environment.outRoot, { recursive: true });
	appendFileSync(
		join(environment.outRoot, "installs.jsonl"),
		`${JSON.stringify(record)}\n`,
	);

	return outcome.status;
}

export function shimScript(pm: PackageManagerId, binary: string) {
	const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
	return `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(import.meta.filename)} ${pm} ${quote(binary)} "$@"\n`;
}

if (import.meta.main) {
	const [pm, binary, ...args] = process.argv.slice(2);
	if (!isPackageManagerId(pm) || !binary)
		throw new Error(`Unknown Install Shim Call: ${process.argv.join(" ")}`);

	process.exitCode = shim(pm, binary, args);
}
