import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import {
	classifyFailure,
	type FailureKind,
	resolvedVersions,
	type VersionChange,
	versionChanges,
} from "../src/utils/drift.ts";
import {
	caseKeyOf,
	lockfileOfSnapshotPath,
} from "../src/utils/install-snapshot.ts";
import {
	reportSucceeded,
	type SmokeResult,
	smokeResults,
} from "../src/utils/smoke-results.ts";
import { gitHubFromEnvironment } from "./github.mts";

const issueTitle = "Install smoke drift";
const issueMarker = "<!-- forge-install-smoke-drift -->";
const snapshotRoot = "tests/scenarios/snapshots";
const listedChanges = 20;
const bodyLimit = 60_000;

const InstallLine = Schema.Struct({
	case: Schema.String,
	snapshot: Schema.String,
	status: Schema.optional(Schema.Number),
});

const Issue = Schema.Struct({
	number: Schema.Number,
	title: Schema.String,
	body: Schema.optional(Schema.NullOr(Schema.String)),
	pull_request: Schema.optional(Schema.Unknown),
});

const decodeIssue = Schema.decodeUnknownSync(Issue);
const decodeIssues = Schema.decodeUnknownSync(Schema.Array(Issue));
const decodeInstall = Schema.decodeUnknownSync(InstallLine);

interface Artifact {
	readonly name: string;
	readonly root: string;
	readonly floating: ReadonlyArray<SmokeResult>;
	readonly pinned: ReadonlyArray<SmokeResult>;
	readonly succeeded: boolean;
}

interface Failure {
	readonly result: SmokeResult;
	readonly kind: FailureKind;
	readonly changes: ReadonlyArray<VersionChange> | undefined;
}

function readJson(path: string): unknown {
	return JSON.parse(readFileSync(path, "utf-8"));
}

function readArtifact(name: string, root: string): Artifact {
	const reports = readdirSync(root).filter((file) => file.endsWith(".json"));
	const floating = reports.filter((file) => !file.endsWith("-pinned.json"));
	const pinned = reports.filter((file) => file.endsWith("-pinned.json"));
	const outcomesPath = join(root, "step-outcomes.txt");
	const outcomes = new Map<string, string>();
	for (const line of (existsSync(outcomesPath)
		? readFileSync(outcomesPath, "utf-8")
		: ""
	).split("\n")) {
		const [file, outcome] = line.split(" ");
		if (file && outcome) outcomes.set(file, outcome);
	}

	const required = name.endsWith("-email")
		? ["email-upgrade.json"]
		: name.endsWith("-1")
			? ["install-smoke.json", "tarball-smoke.json"]
			: ["install-smoke.json"];

	return {
		name,
		root,
		floating: floating.flatMap((file) =>
			smokeResults(readJson(join(root, file))),
		),
		pinned: pinned.flatMap((file) => smokeResults(readJson(join(root, file)))),
		succeeded:
			required.every(
				(file) => floating.includes(file) && outcomes.get(file) === "success",
			) &&
			floating.every((file) => reportSucceeded(readJson(join(root, file)))),
	};
}

function readInstalls(path: string) {
	if (!existsSync(path)) return [];

	return readFileSync(path, "utf-8")
		.split("\n")
		.filter((line) => line.length > 0)
		.map((line) => decodeInstall(JSON.parse(line)));
}

function committedSnapshot(snapshot: string) {
	const match = /^(.+?)(?:\.(\d+))?\.([a-z-]+\.(?:yaml|json|lock))$/.exec(
		snapshot,
	);

	if (!match?.[1] || !match[3]) return undefined;

	for (let ordinal = Number(match[2] ?? 1); ordinal >= 1; ordinal--) {
		const path = join(
			snapshotRoot,
			`${match[1]}${ordinal > 1 ? `.${ordinal}` : ""}.${match[3]}`,
		);

		if (existsSync(path)) return path;
	}

	return undefined;
}

function floatingChanges(artifact: Artifact, result: SmokeResult) {
	const key = caseKeyOf(result.file, result.name);
	const installs = readInstalls(
		join(artifact.root, "install-snapshot", "installs.jsonl"),
	).filter((install) => install.case === key);

	const compared = installs.map((install) => {
		const lockfile = lockfileOfSnapshotPath(install.snapshot);
		const floatingPath = join(
			artifact.root,
			"install-snapshot",
			"snapshots",
			install.snapshot,
		);

		const snapshotPath = committedSnapshot(install.snapshot);
		if (!lockfile || !snapshotPath || !existsSync(floatingPath))
			return undefined;

		return versionChanges(
			resolvedVersions(lockfile, readFileSync(snapshotPath, "utf-8")),
			resolvedVersions(lockfile, readFileSync(floatingPath, "utf-8")),
		);
	});

	if (compared.length === 0 || compared.some((changes) => !changes))
		return undefined;

	return compared.flatMap((changes) => changes ?? []);
}

function strictMissing(artifact: Artifact, result: SmokeResult) {
	const key = caseKeyOf(result.file, result.name);

	return readInstalls(
		join(artifact.root, "install-snapshot-pinned", "installs.jsonl"),
	).some(
		(install) =>
			install.case === key &&
			install.status !== 0 &&
			!existsSync(join(snapshotRoot, install.snapshot)),
	);
}

function failuresOf(
	artifacts: ReadonlyArray<Artifact>,
): ReadonlyArray<Failure> {
	return artifacts.flatMap((artifact) =>
		artifact.floating
			.filter((result) => result.status === "failed")
			.map((result) => {
				const pinned = artifact.pinned.find(
					(candidate) =>
						candidate.file === result.file && candidate.name === result.name,
				);

				const changes = floatingChanges(artifact, result);
				const pinnedStatus = strictMissing(artifact, result)
					? undefined
					: pinned?.status;

				return {
					result,
					kind: classifyFailure(pinnedStatus, changes),
					changes,
				};
			}),
	);
}

function changeLines(changes: ReadonlyArray<VersionChange> | undefined) {
	if (!changes)
		return [
			"- No floating lockfile to compare, so the versions that moved are unknown.",
		];

	const listed = changes
		.slice(0, listedChanges)
		.map(
			(change) =>
				`- ${change.name}: ${change.snapshot.join(", ") || "absent"} in the snapshot, ${change.floating.join(", ") || "absent"} floating`,
		);

	return changes.length > listedChanges
		? [...listed, `- and ${changes.length - listedChanges} more`]
		: listed;
}

function issueBody(
	failures: ReadonlyArray<Failure>,
	incomplete: ReadonlyArray<string>,
	sha: string,
	runUrl: string | undefined,
) {
	const run = runUrl
		? `[the Smoke Drift run](${runUrl})`
		: "the Smoke Drift run";

	const of = (kind: FailureKind) =>
		failures.filter((failure) => failure.kind === kind);

	const section = (title: string, lines: ReadonlyArray<string>) =>
		lines.length > 0 ? [`## ${title}`, "", ...lines, ""] : [];

	const names = (kind: FailureKind) =>
		of(kind).map((failure) => `- ${failure.result.name}`);

	const body = [
		issueMarker,
		`The nightly floating install smoke failed against the live registry. Last seen in ${run} of ${sha}.`,
		"",
		...section(
			"Drift: fails floating, passes on the snapshot",
			of("drift").flatMap((failure, index) => [
				...(index > 0 ? [""] : []),
				`### ${failure.result.name}`,
				"",
				...changeLines(failure.changes),
			]),
		),
		...section("Also fails on the snapshot", names("broken")),
		...section(
			"Failed floating with no version change, likely flaky",
			names("unchanged"),
		),
		...section("Failed floating, no pinned run", names("unpinned")),
		...section(
			"Jobs that failed or left no complete report",
			incomplete.map((name) => `- ${name}`),
		),
		"Drifted cases still pass on pull requests, which install the snapshot. To take the newer versions, fix the cause and delete the case's files under `tests/scenarios/snapshots` in the same pull request; its smoke run resolves them again and commits the result. A case that also fails on the snapshot fails on pull requests too.",
		"",
		"The first nightly run with every case green closes this issue.",
	].join("\n");

	return body.length > bodyLimit
		? `${body.slice(0, bodyLimit)}\n\nThe rest is cut to fit the issue. ${run} lists every case.`
		: body;
}

async function openIssue() {
	const github = gitHubFromEnvironment("forge-smoke-drift");
	for (let page = 1; ; page++) {
		const issues = await github.request(
			decodeIssues,
			"GET",
			`/issues?state=open&per_page=100&page=${page}`,
		);

		const match = issues.find(
			(issue) =>
				issue.title === issueTitle &&
				issue.pull_request === undefined &&
				issue.body?.startsWith(issueMarker),
		);

		if (match) return { github, number: match.number };
		if (issues.length < 100) return { github, number: undefined };
	}
}

const artifactsRoot = process.argv[2];
if (!artifactsRoot) throw new Error("Missing Drift Artifacts Path");

const expected = (process.env.DRIFT_EXPECTED_ARTIFACTS ?? "")
	.split(",")
	.filter((name) => name.length > 0);

const present = existsSync(artifactsRoot) ? readdirSync(artifactsRoot) : [];
const artifacts = present.map((name) =>
	readArtifact(name, join(artifactsRoot, name)),
);

const incomplete = expected.filter(
	(name) =>
		!artifacts.some((artifact) => artifact.name === name && artifact.succeeded),
);

const failures = failuresOf(artifacts);
const count = (kind: FailureKind) =>
	failures.filter((failure) => failure.kind === kind).length;

const green = incomplete.length === 0 && failures.length === 0;
const report =
	count("drift") > 0 ||
	count("broken") > 0 ||
	count("unpinned") > 0 ||
	incomplete.length > 0;

const body = issueBody(
	failures,
	incomplete,
	process.env.GITHUB_SHA ?? "main",
	process.env.DRIFT_RUN_URL,
);

const summary = [
	"## Install Smoke Drift",
	"",
	`- Failed floating: ${failures.length}`,
	`- Drift: ${count("drift")}, also failing pinned: ${count("broken")}, no version change: ${count("unchanged")}, no pinned run: ${count("unpinned")}`,
	...(incomplete.length > 0
		? [`- Incomplete reports: ${incomplete.join(", ")}`]
		: []),
	"",
	...(report ? [body, ""] : []),
].join("\n");

process.stdout.write(summary);

if (process.env.GITHUB_STEP_SUMMARY)
	appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);

if (process.env.DRIFT_WRITE_ISSUE === "true") {
	const { github, number } = await openIssue();
	if (number === undefined) {
		if (report)
			await github.request(decodeIssue, "POST", "/issues", {
				title: issueTitle,
				body,
			});
	} else if (green)
		await github.request(decodeIssue, "PATCH", `/issues/${number}`, {
			state: "closed",
			state_reason: "completed",
		});
	else if (report)
		await github.request(decodeIssue, "PATCH", `/issues/${number}`, { body });
}
