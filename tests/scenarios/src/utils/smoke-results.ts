import { Schema } from "effect";

const VitestReport = Schema.Struct({
	testResults: Schema.Array(
		Schema.Struct({
			name: Schema.String,
			assertionResults: Schema.Array(
				Schema.Struct({
					ancestorTitles: Schema.Array(Schema.String),
					title: Schema.String,
					status: Schema.String,
				}),
			),
		}),
	),
});

export interface SmokeResult {
	readonly file: string;
	readonly name: string;
	readonly status: string;
}

export function smokeResults(json: unknown): ReadonlyArray<SmokeResult> {
	return Schema.decodeUnknownSync(VitestReport)(json).testResults.flatMap(
		(file) =>
			file.assertionResults.map((assertion) => ({
				file: file.name,
				name: [...assertion.ancestorTitles, assertion.title].join(" > "),
				status: assertion.status,
			})),
	);
}

const escapeRegExp = (value: string) =>
	value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

export function rerunArguments(results: ReadonlyArray<SmokeResult>) {
	const failed = results.filter((result) => result.status === "failed");
	if (failed.length === 0) return undefined;

	return {
		files: [...new Set(failed.map((result) => result.file))].sort(),
		pattern: `^(?:${failed.map((result) => escapeRegExp(result.name)).join("|")})$`,
	};
}

const ReportOutcome = Schema.Struct({
	success: Schema.Boolean,
	numPassedTests: Schema.Number,
});

export function reportSucceeded(json: unknown) {
	const outcome = Schema.decodeUnknownSync(ReportOutcome)(json);
	return outcome.success && outcome.numPassedTests > 0;
}
