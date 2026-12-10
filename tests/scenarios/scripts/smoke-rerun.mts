import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { rerunArguments, smokeResults } from "../src/utils/smoke-results.ts";

const [reportPath, outputPath] = process.argv.slice(2);
if (!reportPath || !outputPath)
	throw new Error(
		"Missing Smoke Rerun Paths: <floating report> <pinned report>",
	);

if (!existsSync(reportPath)) {
	console.log(
		`No floating report at ${reportPath}, so there is nothing to rerun.`,
	);

	process.exit(0);
}

const rerun = rerunArguments(
	smokeResults(JSON.parse(readFileSync(reportPath, "utf-8"))),
);

if (!rerun) {
	console.log(
		"Every floating case passed, so there is nothing to rerun pinned.",
	);

	process.exit(0);
}

const result = spawnSync(
	"pnpm",
	[
		"exec",
		"vitest",
		"run",
		...rerun.files,
		"--maxWorkers=3",
		"--testNamePattern",
		rerun.pattern,
		"--reporter=default",
		"--reporter=json",
		`--outputFile.json=${outputPath}`,
	],
	{
		env: {
			...process.env,
			FORGE_SMOKE_SNAPSHOT: "strict",
			FORGE_SMOKE_SNAPSHOT_OUT: "install-snapshot-pinned",
			FORGE_SMOKE_TIMINGS: "",
		},
		stdio: "inherit",
	},
);

process.exitCode = result.status ?? 1;
