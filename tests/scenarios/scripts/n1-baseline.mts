import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { compareCliVersions } from "@ryuugg/core";

const main = "origin/main";
const minimumAgeDays = 30;

function git(...args: ReadonlyArray<string>) {
	return execFileSync("git", args, { encoding: "utf-8" }).trim();
}

function highestTag() {
	return git("tag", "--list", "v*")
		.split("\n")
		.filter((tag) => compareCliVersions(tag.slice(1), "0.0.0") !== undefined)
		.sort(
			(left, right) => compareCliVersions(left.slice(1), right.slice(1)) ?? 0,
		)
		.at(-1);
}

function describeCommit(ref: string) {
	return git("log", "-1", "--format=committed %cs, %s", ref);
}

function chooseBaseline() {
	const tag = highestTag();
	if (tag !== undefined)
		return {
			ref: git("rev-parse", `${tag}^{commit}`),
			reason: `${tag}, the highest v tag`,
		};

	const cutoff = new Date(Date.now() - minimumAgeDays * 86_400_000);
	const aged = git(
		"rev-list",
		"-1",
		"--first-parent",
		`--before=${cutoff.toISOString()}`,
		main,
	);

	if (aged !== "")
		return {
			ref: aged,
			reason: `the newest commit on main at least ${minimumAgeDays} days old (${describeCommit(aged)})`,
		};

	const oldest = git("rev-list", "--max-parents=0", "--first-parent", main)
		.split("\n")
		.at(-1);

	if (oldest === undefined || oldest === "")
		throw new Error(`Missing Baseline Commit: ${main} has no history`);

	return {
		ref: oldest,
		reason: `the oldest commit, since main has none ${minimumAgeDays} days old (${describeCommit(oldest)})`,
	};
}

const baseline = chooseBaseline();
const line = `N-1 baseline: ${baseline.ref}, ${baseline.reason}`;

console.log(line);

if (process.env.GITHUB_OUTPUT)
	appendFileSync(
		process.env.GITHUB_OUTPUT,
		`ref=${baseline.ref}\nreason=${baseline.reason}\n`,
	);

if (process.env.GITHUB_STEP_SUMMARY)
	appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
