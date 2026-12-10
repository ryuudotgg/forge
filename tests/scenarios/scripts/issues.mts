import { Schema } from "effect";
import type { GitHub } from "./github.mts";

const Issue = Schema.Struct({
	number: Schema.Number,
	title: Schema.String,
	body: Schema.optional(Schema.NullOr(Schema.String)),
	pull_request: Schema.optional(Schema.Unknown),
});

export const decodeIssue = Schema.decodeUnknownSync(Issue);
const decodeIssues = Schema.decodeUnknownSync(Schema.Array(Issue));
export async function openIssueNumber(
	github: GitHub,
	title: string,
	marker: string,
) {
	for (let page = 1; ; page++) {
		const issues = await github.request(
			decodeIssues,
			"GET",
			`/issues?state=open&per_page=100&page=${page}`,
		);

		const match = issues.find(
			(issue) =>
				issue.title === title &&
				issue.pull_request === undefined &&
				issue.body?.startsWith(marker),
		);

		if (match) return match.number;
		if (issues.length < 100) return undefined;
	}
}
