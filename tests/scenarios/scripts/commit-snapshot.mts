// Runs with a contents: write token, so it imports no package: nothing installed runs beside it.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { resolvedVersions, versionChanges } from "../src/utils/drift.ts";
import {
	lockfileOfSnapshotPath,
	untrustedResolutions,
} from "../src/utils/install-snapshot.ts";
import { gitHubFromEnvironment, isRecord } from "./github.mts";

const snapshotRoot = "tests/scenarios/snapshots";
const commitMessage = "test: move install smoke snapshot";
const batchBytes = 6_000_000;
const summaryChanges = 8;
const refreshDepth = 20;
const snapshotAuthor = "depot-code-access[bot]";
const snapshotCommitter = "web-flow";

const createCommitOnBranch = `mutation ($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid } }
}`;

interface Install {
	readonly case: string;
	readonly snapshot: string;
	readonly sha256: string | null;
	readonly moved: boolean;
	readonly status: number;
}

interface MovedSnapshot {
	readonly path: string;
	readonly contents: string;
	readonly summary: string;
}

function decodeInstall(line: string): Install {
	const value: unknown = JSON.parse(line);
	if (
		!isRecord(value) ||
		typeof value.case !== "string" ||
		typeof value.snapshot !== "string" ||
		(typeof value.sha256 !== "string" && value.sha256 !== null) ||
		typeof value.moved !== "boolean" ||
		typeof value.status !== "number"
	)
		throw new Error(`Unreadable Install Record: ${line}`);

	return {
		case: value.case,
		snapshot: value.snapshot,
		sha256: value.sha256,
		moved: value.moved,
		status: value.status,
	};
}

function readInstalls(artifact: string) {
	const path = join(artifact, "install-snapshot", "installs.jsonl");
	if (!existsSync(path)) return [];

	return readFileSync(path, "utf-8")
		.split("\n")
		.filter((line) => line.length > 0)
		.map(decodeInstall);
}

function snapshotFiles(root: string) {
	if (!existsSync(root)) return [];

	return readdirSync(root, { recursive: true, withFileTypes: true }).flatMap(
		(entry) => {
			const path = relative(root, join(entry.parentPath, entry.name));
			if (entry.isDirectory()) return [];
			if (!entry.isFile())
				throw new Error(`Untrusted Snapshot Entry: ${path} is not a file`);

			return [path];
		},
	);
}

function describeChanges(path: string, lockfile: string, contents: string) {
	const committedPath = join(snapshotRoot, path);
	if (!existsSync(committedPath)) return `${path}: new`;

	const changes = versionChanges(
		resolvedVersions(lockfile, readFileSync(committedPath, "utf-8")),
		resolvedVersions(lockfile, contents),
	);

	const listed = changes
		.slice(0, summaryChanges)
		.map(
			(change) =>
				`${change.name} ${change.snapshot.join(", ") || "none"} to ${change.floating.join(", ") || "none"}`,
		);

	const more =
		changes.length > summaryChanges
			? [`and ${changes.length - summaryChanges} more`]
			: [];

	return `${path}: ${[...listed, ...more].join("; ") || "metadata only"}`;
}

function checkedSnapshot(path: string, contents: string): MovedSnapshot {
	const lockfile = lockfileOfSnapshotPath(path);
	if (!lockfile) throw new Error(`Untrusted Snapshot Path: ${path}`);

	if (resolvedVersions(lockfile, contents).size === 0)
		throw new Error(`Unreadable Snapshot: ${path}`);

	const untrusted = untrustedResolutions(lockfile, contents);
	if (untrusted.length > 0)
		throw new Error(
			`Untrusted Snapshot Source: ${path} resolves ${untrusted.join(", ")}`,
		);

	return { path, contents, summary: describeChanges(path, lockfile, contents) };
}

function collect(artifactsRoot: string, expected: ReadonlyArray<string>) {
	const moved = new Map<string, MovedSnapshot>();
	const failed: Install[] = [];
	const present = readdirSync(artifactsRoot);

	const missing = expected.filter(
		(name) =>
			!present.includes(name) ||
			!existsSync(
				join(artifactsRoot, name, "install-snapshot", "installs.jsonl"),
			),
	);

	if (missing.length > 0)
		throw new Error(`Missing Install Logs: ${missing.join(", ")}`);

	for (const name of present) {
		const artifact = join(artifactsRoot, name);
		const root = join(artifact, "install-snapshot", "snapshots");
		const installs = readInstalls(artifact);

		failed.push(...installs.filter((install) => install.status !== 0));

		const published = new Map(
			installs
				.filter((install) => install.moved && install.status === 0)
				.map((install) => [install.snapshot, install.sha256]),
		);

		const files = snapshotFiles(root);
		const unwritten = [...published.keys()].filter(
			(path) => !files.includes(path),
		);

		if (unwritten.length > 0)
			throw new Error(
				`Missing Moved Snapshots: ${unwritten.join(", ")} in ${name}`,
			);

		for (const path of files) {
			const bytes = readFileSync(join(root, path));
			const sha256 = createHash("sha256").update(bytes).digest("hex");
			if (published.get(path) !== sha256)
				throw new Error(
					`Untrusted Snapshot Path: ${path} matches no successful install in ${name}`,
				);

			const contents = bytes.toString("utf-8");
			const earlier = moved.get(path);
			if (earlier && earlier.contents !== contents)
				throw new Error(
					`Conflicting Snapshot: ${path} differs between artifacts`,
				);

			moved.set(path, checkedSnapshot(path, contents));
		}
	}

	return {
		moved: [...moved.values()].sort((first, second) =>
			first.path.localeCompare(second.path),
		),
		failed,
	};
}

function batches(moved: ReadonlyArray<MovedSnapshot>) {
	const grouped: MovedSnapshot[][] = [];

	let bytes = Number.POSITIVE_INFINITY;
	for (const snapshot of moved) {
		const size = Buffer.byteLength(snapshot.contents);
		if (bytes + size > batchBytes) {
			grouped.push([]);
			bytes = 0;
		}

		grouped.at(-1)?.push(snapshot);
		bytes += size;
	}

	return grouped;
}

interface HeadCommit {
	readonly headline: string | undefined;
	readonly byBot: boolean;
	readonly files: ReadonlyArray<string>;
	readonly parents: ReadonlyArray<string>;
}

function decodeHeadCommit(json: unknown): HeadCommit {
	if (!isRecord(json) || !isRecord(json.commit))
		throw new Error("Unreadable Head Commit");

	const message =
		typeof json.commit.message === "string" ? json.commit.message : "";

	const files = Array.isArray(json.files)
		? json.files.flatMap((file) =>
				isRecord(file) && typeof file.filename === "string"
					? [file.filename]
					: [],
			)
		: [];

	const parents = Array.isArray(json.parents)
		? json.parents.flatMap((parent) =>
				isRecord(parent) && typeof parent.sha === "string" ? [parent.sha] : [],
			)
		: [];

	const login = (value: unknown) =>
		isRecord(value) && typeof value.login === "string" ? value.login : "";

	return {
		headline: message.split("\n")[0],
		byBot:
			login(json.author) === snapshotAuthor &&
			login(json.committer) === snapshotCommitter,
		files,
		parents,
	};
}

function decodeCreatedCommit(json: unknown) {
	const created =
		isRecord(json) &&
		isRecord(json.data) &&
		isRecord(json.data.createCommitOnBranch) &&
		isRecord(json.data.createCommitOnBranch.commit)
			? json.data.createCommitOnBranch.commit.oid
			: undefined;

	if (typeof created !== "string") throw new Error("Unreadable Created Commit");

	return created;
}

function output(name: string, value: string) {
	const path = process.env.GITHUB_OUTPUT;
	if (path) appendFileSync(path, `${name}=${value}\n`);
}

function summary(lines: ReadonlyArray<string>) {
	const text = `${lines.join("\n")}\n`;
	process.stdout.write(text);

	const path = process.env.GITHUB_STEP_SUMMARY;
	if (path) appendFileSync(path, text);
}

async function commitToBranch(
	moved: ReadonlyArray<MovedSnapshot>,
	branch: string,
	testedHead: string,
) {
	const github = gitHubFromEnvironment("forge-install-snapshot");

	const refreshed = new Set<string>();

	let sha: string | undefined = testedHead;
	for (let depth = 0; sha && depth < refreshDepth; depth++) {
		const commit: HeadCommit = await github.request(
			decodeHeadCommit,
			"GET",
			`/commits/${sha}`,
		);

		if (commit.headline !== commitMessage || !commit.byBot) break;

		for (const file of commit.files) refreshed.add(file);
		sha = commit.parents.length === 1 ? commit.parents[0] : undefined;
	}

	const again = moved
		.map((snapshot) => `${snapshotRoot}/${snapshot.path}`)
		.filter((path) => refreshed.has(path));

	if (again.length > 0)
		throw new Error(
			`Snapshot Loop: ${again.join(", ")} moved in the refresh below ${testedHead} and moved again`,
		);

	let expectedHeadOid = testedHead;
	for (const batch of batches(moved))
		expectedHeadOid = await github.graphql(
			decodeCreatedCommit,
			createCommitOnBranch,
			{
				input: {
					branch: {
						branchName: branch,
						repositoryNameWithOwner: github.repository,
					},
					expectedHeadOid,
					fileChanges: {
						additions: batch.map((snapshot) => ({
							contents: Buffer.from(snapshot.contents).toString("base64"),
							path: `${snapshotRoot}/${snapshot.path}`,
						})),
					},
					message: { headline: commitMessage },
				},
			},
		);

	return expectedHeadOid;
}

const artifactsRoot = process.argv[2];
if (!artifactsRoot) throw new Error("Missing Snapshot Artifacts Path");

const expected = (process.env.SNAPSHOT_EXPECTED_ARTIFACTS ?? "")
	.split(",")
	.filter((name) => name.length > 0);

const { moved, failed } = collect(artifactsRoot, expected);
output("moved", String(moved.length));
output("failed", String(failed.length));

const failures =
	failed.length > 0
		? [
				"",
				`${failed.length} installs failed:`,
				...failed.map(
					(install) =>
						`- ${install.case} (${install.snapshot}) exited ${install.status}`,
				),
			]
		: [];

const changes = moved.map((snapshot) => `- ${snapshot.summary}`);
const branch = process.env.SNAPSHOT_BRANCH;
const testedHead = process.env.SNAPSHOT_HEAD;
if (moved.length === 0)
	summary([
		"## Install Snapshot",
		"",
		"Every install matched its snapshot.",
		...failures,
	]);
else if (!branch || !testedHead)
	summary([
		"## Install Snapshot",
		"",
		`${moved.length} snapshots moved. This run cannot commit them, so download the install-smoke-pinned artifacts and commit each file under install-snapshot/snapshots to ${snapshotRoot}.`,
		"",
		...changes,
		...failures,
	]);
else {
	const committed = await commitToBranch(moved, branch, testedHead);
	output("committed", committed);

	summary([
		"## Install Snapshot",
		"",
		`${moved.length} snapshots moved and were committed to ${branch} as ${committed}. The run on that commit is the one that gates.`,
		"",
		...changes,
		...failures,
	]);
}
