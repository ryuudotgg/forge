export type ResolvedVersions = ReadonlyMap<string, ReadonlySet<string>>;

function collect(pairs: Iterable<readonly [string, string]>): ResolvedVersions {
	const versions = new Map<string, Set<string>>();
	for (const [name, version] of pairs) {
		const known = versions.get(name) ?? new Set<string>();
		known.add(version);
		versions.set(name, known);
	}

	return versions;
}

function* pnpmPackages(lockfile: string): Generator<readonly [string, string]> {
	for (const document of lockfile.split(/^packages:$/m).slice(1)) {
		const section = document.split(/^\S/m)[0] ?? "";
		for (const match of section.matchAll(
			/^ {2}'?((?:@[^@/\s']+\/)?[^@\s']+)@([^(\s':]+)/gm,
		))
			if (match[1] && match[2]) yield [match[1], match[2]];
	}
}

function* npmPackages(lockfile: string): Generator<readonly [string, string]> {
	const parsed: unknown = JSON.parse(lockfile);
	if (
		typeof parsed !== "object" ||
		parsed === null ||
		!("packages" in parsed) ||
		typeof parsed.packages !== "object" ||
		parsed.packages === null
	)
		return;

	for (const [path, entry] of Object.entries(parsed.packages)) {
		const name = path.split("node_modules/").at(-1);
		if (!path.includes("node_modules/") || !name) continue;

		if (
			typeof entry === "object" &&
			entry !== null &&
			"version" in entry &&
			typeof entry.version === "string"
		)
			yield [name, entry.version];
	}
}

function* yarnPackages(lockfile: string): Generator<readonly [string, string]> {
	for (const match of lockfile.matchAll(
		/^ {2}resolution: "((?:@[^@/"]+\/)?[^@"]+)@npm:([^"]+)"$/gm,
	))
		if (match[1] && match[2]) yield [match[1], match[2]];
}

function* bunPackages(lockfile: string): Generator<readonly [string, string]> {
	for (const match of lockfile.matchAll(
		/: \["((?:@[^@/"]+\/)?[^@"]+)@([^":]+)"/g,
	))
		if (match[1] && match[2]) yield [match[1], match[2]];
}

const readers: Record<
	string,
	(lockfile: string) => Iterable<readonly [string, string]>
> = {
	"pnpm-lock.yaml": pnpmPackages,
	"package-lock.json": npmPackages,
	"yarn.lock": yarnPackages,
	"bun.lock": bunPackages,
};

export function resolvedVersions(
	lockfileName: string,
	lockfile: string,
): ResolvedVersions {
	const read = readers[lockfileName];
	if (!read) throw new Error(`Unknown Lockfile: ${lockfileName}`);
	return collect(read(lockfile));
}

export interface VersionChange {
	readonly name: string;
	readonly snapshot: ReadonlyArray<string>;
	readonly floating: ReadonlyArray<string>;
}

const sorted = (versions: ReadonlySet<string> | undefined) =>
	[...(versions ?? [])].sort();

export function versionChanges(
	snapshot: ResolvedVersions,
	floating: ResolvedVersions,
): ReadonlyArray<VersionChange> {
	const names = new Set([...snapshot.keys(), ...floating.keys()]);
	return [...names]
		.sort()
		.map((name) => ({
			name,
			snapshot: sorted(snapshot.get(name)),
			floating: sorted(floating.get(name)),
		}))
		.filter(
			(change) => change.snapshot.join(" ") !== change.floating.join(" "),
		);
}

export type FailureKind = "drift" | "broken" | "unchanged" | "unpinned";

export function classifyFailure(
	pinnedStatus: string | undefined,
	changes: ReadonlyArray<VersionChange> | undefined,
): FailureKind {
	if (pinnedStatus === "failed") return "broken";
	if (pinnedStatus !== "passed") return "unpinned";
	return changes?.length === 0 ? "unchanged" : "drift";
}
