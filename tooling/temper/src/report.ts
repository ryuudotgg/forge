import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
	formatRange,
	isRecord,
	isTemperComment,
	lineCoverage,
	metricPct,
	type PackageReport,
	parseAddedLines,
	parseTestDelta,
	render,
	type TestDelta,
	toRanges,
} from "./tempering.ts";

const PACKAGES = {
	"@ryuugg/core": "packages/core",
	"@ryuugg/forge": "packages/cli",
	"@ryuugg/generators": "packages/generators",
};

class GitHubRequestError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.status = status;
	}
}

function git(args: readonly string[], cwd?: string): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});
}

function readJson(path: string): unknown {
	return JSON.parse(readFileSync(path, "utf8"));
}

function readCoverageFile(path: string): unknown {
	try {
		return readJson(path);
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT")
			throw new Error(
				`Missing Coverage Report: ${path} (run \`pnpm test:coverage\` first)`,
			);

		throw new Error(`Malformed Coverage Report: ${path} (${String(error)})`);
	}
}

function pullRequestNumber(): number | undefined {
	const eventPath = process.env.GITHUB_EVENT_PATH;
	if (!eventPath) return undefined;

	const event = readJson(eventPath);
	if (
		isRecord(event) &&
		isRecord(event.pull_request) &&
		typeof event.pull_request.number === "number"
	)
		return event.pull_request.number;

	return undefined;
}

async function github(
	token: string,
	method: string,
	url: string,
	body?: unknown,
): Promise<unknown> {
	const response = await fetch(url, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers: {
			accept: "application/vnd.github+json",
			authorization: `Bearer ${token}`,
			...(body !== undefined && { "content-type": "application/json" }),
			"user-agent": "temper-report",
			"x-github-api-version": "2026-03-10",
		},
		method,
	});

	if (!response.ok)
		throw new GitHubRequestError(
			`GitHub Request Failed: ${response.status} from ${method} ${url}: ${await response.text()}`,
			response.status,
		);

	return response.json();
}

async function upsertComment(
	token: string,
	repository: string,
	pullRequest: number,
	body: string,
): Promise<void> {
	const api = process.env.GITHUB_API_URL || "https://api.github.com";
	const base = `${api}/repos/${repository}`;
	for (let page = 1; ; page++) {
		const comments = await github(
			token,
			"GET",
			`${base}/issues/${pullRequest}/comments?per_page=100&page=${page}`,
		);

		if (!Array.isArray(comments)) break;

		for (const comment of comments)
			if (
				isRecord(comment) &&
				typeof comment.id === "number" &&
				typeof comment.body === "string" &&
				isTemperComment(comment.body)
			) {
				await github(token, "PATCH", `${base}/issues/comments/${comment.id}`, {
					body,
				});

				return;
			}

		if (comments.length < 100) break;
	}

	await github(token, "POST", `${base}/issues/${pullRequest}/comments`, {
		body,
	});
}

const root = git(["rev-parse", "--show-toplevel"]).trim();

const sourceDirs = Object.values(PACKAGES).map((directory) =>
	join(directory, "src"),
);

const ciBase = process.env.GITHUB_BASE_REF;
const diffRange = ciBase
	? `origin/${ciBase}...HEAD`
	: git(["merge-base", "origin/main", "HEAD"], root).trim();

function diffAgainstBase(paths: readonly string[]): string {
	return git(
		[
			"-c",
			"core.quotePath=false",
			"diff",
			"--unified=0",
			"--no-color",
			"--src-prefix=a/",
			"--dst-prefix=b/",
			diffRange,
			"--",
			...paths,
		],
		root,
	);
}

function testDelta(): TestDelta | undefined {
	try {
		return parseTestDelta(
			diffAgainstBase([".", ":(exclude)tests/scenarios/snapshots"]),
		);
	} catch (error) {
		console.warn(`Proof Load Not Weighed: ${String(error)}`);
		return undefined;
	}
}

const added = parseAddedLines(diffAgainstBase(sourceDirs));

const reports: PackageReport[] = [];
const brittleRefs: string[] = [];

let tempered = 0;
let brittle = 0;
for (const [name, directory] of Object.entries(PACKAGES)) {
	const coverageDir = join(root, directory, "coverage");
	const summaryPath = join(coverageDir, "coverage-summary.json");
	const summary = readCoverageFile(summaryPath);

	reports.push({
		branches: metricPct(summary, "branches", summaryPath),
		lines: metricPct(summary, "lines", summaryPath),
		name,
	});

	const final = readCoverageFile(join(coverageDir, "coverage-final.json"));
	if (!isRecord(final)) continue;

	for (const [filePath, fileCoverage] of Object.entries(final)) {
		const marker = `/${directory}/`;
		const index = filePath.lastIndexOf(marker);
		const relPath =
			index === -1
				? relative(root, filePath)
				: join(directory, filePath.slice(index + marker.length));

		const addedLines = added.get(relPath);
		if (!addedLines) continue;

		const coverage = lineCoverage(fileCoverage);
		const brittleLines: number[] = [];
		for (const line of addedLines) {
			const count = coverage.get(line);
			if (count === undefined) continue;

			if (count > 0) tempered++;
			else brittleLines.push(line);
		}

		brittle += brittleLines.length;

		for (const range of toRanges(brittleLines))
			brittleRefs.push(formatRange(relPath, range));
	}
}

const body = render(reports, tempered, brittle, brittleRefs, testDelta());
if (process.env.GITHUB_STEP_SUMMARY)
	appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${body}\n`);

const token = process.env.GITHUB_TOKEN;
const repository = process.env.GITHUB_REPOSITORY;
const pullRequest = pullRequestNumber();
if (!token || !repository || pullRequest === undefined) console.log(body);
else
	try {
		await upsertComment(token, repository, pullRequest, body);
	} catch (error) {
		if (error instanceof GitHubRequestError && error.status === 403)
			console.warn(`Comment Forbidden (likely a fork): ${error.message}`);
		else throw error;
	}
