import { Schema } from "effect";

export class GitHubRequestError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.status = status;
	}
}

export type Decode<A> = (json: unknown) => A;

export interface GitHub {
	readonly repository: string;
	request<A>(
		decode: Decode<A>,
		method: string,
		path: string,
		body?: unknown,
	): Promise<A>;
	graphql<A>(
		decode: Decode<A>,
		query: string,
		variables: Record<string, unknown>,
	): Promise<A>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function graphqlErrors(json: unknown) {
	if (!isRecord(json) || !Array.isArray(json.errors)) return [];

	return json.errors.map((error) =>
		isRecord(error) && typeof error.message === "string"
			? error.message
			: JSON.stringify(error),
	);
}

function requiredEnv(name: string) {
	const value = process.env[name];
	if (!value) throw new Error(`Missing GitHub Variable: ${name}`);
	return value;
}

export function gitHubFromEnvironment(userAgent: string): GitHub {
	const token = requiredEnv("GITHUB_TOKEN");
	const repository = requiredEnv("GITHUB_REPOSITORY");
	const api = process.env.GITHUB_API_URL || "https://api.github.com";

	async function send(method: string, url: string, body?: unknown) {
		const response = await fetch(url, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${token}`,
				...(body !== undefined && { "content-type": "application/json" }),
				"user-agent": userAgent,
				"x-github-api-version": "2026-03-10",
			},
			method,
		});

		if (!response.ok)
			throw new GitHubRequestError(
				`GitHub Request Failed: ${response.status} from ${method} ${url}: ${await response.text()}`,
				response.status,
			);

		const json: unknown = await response.json();
		return json;
	}

	return {
		repository,
		async request(decode, method, path, body) {
			return decode(
				await send(method, `${api}/repos/${repository}${path}`, body),
			);
		},
		async graphql(decode, query, variables) {
			const json = await send("POST", `${api}/graphql`, { query, variables });

			const errors = graphqlErrors(json);
			if (errors.length > 0)
				throw new Error(`GitHub GraphQL Failed: ${errors.join("; ")}`);

			return decode(json);
		},
	};
}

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
