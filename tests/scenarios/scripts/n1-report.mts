import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { Option, Schema } from "effect";
import { gitHubFromEnvironment } from "./github.mts";
import { decodeIssue, openIssueNumber } from "./issues.mts";

const issueTitle = "N-1 evolution failure";
const issueMarker = "<!-- forge-n1-evolution -->";
const messageLimit = 4_000;

const VitestReport = Schema.Struct({
	testResults: Schema.Array(
		Schema.Struct({
			assertionResults: Schema.Array(
				Schema.Struct({
					fullName: Schema.String,
					status: Schema.String,
					failureMessages: Schema.optional(Schema.Array(Schema.String)),
				}),
			),
		}),
	),
});

function failures(reportPath: string | undefined) {
	if (reportPath === undefined || !existsSync(reportPath)) return [];

	const decoded = Schema.decodeUnknownOption(VitestReport)(
		JSON.parse(readFileSync(reportPath, "utf-8")),
	);

	if (Option.isNone(decoded)) return [];

	return decoded.value.testResults
		.flatMap((file) => file.assertionResults)
		.filter((assertion) => assertion.status === "failed")
		.map((assertion) => {
			const message = stripVTControlCharacters(
				(assertion.failureMessages ?? []).join("\n"),
			);

			return [
				`### ${assertion.fullName}`,
				"",
				"```",
				message.length > messageLimit
					? `${message.slice(0, messageLimit)}\n...`
					: message,
				"```",
			].join("\n");
		});
}

function readFailures(reportPath: string | undefined) {
	try {
		return failures(reportPath);
	} catch {
		return [];
	}
}

const result = process.env.N1_RESULT ?? "failure";
const green = result === "success";
const run = process.env.N1_RUN_URL
	? `[the N-1 Evolution run](${process.env.N1_RUN_URL})`
	: "the N-1 Evolution run";

const failed = green ? [] : readFailures(process.argv[2]);
const baseline = process.env.N1_BASELINE_REF
	? `\`${process.env.N1_BASELINE_REF}\`, \`${process.env.N1_BASELINE ?? ""}\``
	: "not chosen, the run failed before it picked one";

const body = [
	issueMarker,
	`The N-1 evolution run failed: the current CLI could not update a drifted project created by the baseline CLI. Last seen in ${run} of ${process.env.GITHUB_SHA ?? "main"}.`,
	"",
	`Baseline: ${baseline}`,
	"",
	...(failed.length === 0
		? [
				"The run failed before the scenario reported a result. Its log has the cause.",
			]
		: failed),
	"",
	"The first green run on main closes this issue.",
].join("\n");

const summary = green ? "N-1 evolution passed.\n" : `${body}\n`;
process.stdout.write(summary);

if (process.env.GITHUB_STEP_SUMMARY)
	appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);

if (process.env.GITHUB_TOKEN) {
	const github = gitHubFromEnvironment("forge-n1-evolution");
	const number = await openIssueNumber(github, issueTitle, issueMarker);
	if (green && number !== undefined)
		await github.request(decodeIssue, "PATCH", `/issues/${number}`, {
			state: "closed",
			state_reason: "completed",
		});

	if (!green && number === undefined)
		await github.request(decodeIssue, "POST", "/issues", {
			title: issueTitle,
			body,
		});

	if (!green && number !== undefined)
		await github.request(decodeIssue, "PATCH", `/issues/${number}`, { body });
}
