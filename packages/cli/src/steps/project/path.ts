import {
	existsSync,
	lstatSync,
	readdirSync,
	readFileSync,
	statSync,
} from "node:fs";
import { join, normalize } from "node:path";
import { isCancel, log, text } from "@clack/prompts";
import { formatSchemaError } from "@ryuugg/core";
import { Result, Schema } from "effect";
import { cancel } from "../../utils/cancel";
import { listAnd } from "../../utils/list";
import { defineStep, SKIP } from "../types";

export const pathSchema = Schema.Trim.pipe(
	Schema.check(
		Schema.isMinLength(1, { message: "You need to provide a path." }),
		Schema.isPattern(/^(\.\/.*|\.)$/, {
			message: "You need to provide a relative path.",
		}),
		Schema.makeFilter(
			(value) => {
				const normalized = normalize(value);
				return normalized !== ".." && !normalized.startsWith("..");
			},
			{ message: "You need to provide a path inside the current directory." },
		),
	),
);

const shownEntryLimit = 3;

function readEntries(path: string) {
	try {
		const stats = statSync(path, { throwIfNoEntry: false });
		if (stats === undefined)
			return lstatSync(path, { throwIfNoEntry: false }) === undefined
				? "missing"
				: "unreadable";

		return stats.isDirectory() ? readdirSync(path).sort() : "file";
	} catch {
		return "unreadable";
	}
}

function interruptedCreate(path: string) {
	try {
		const journal: unknown = JSON.parse(
			readFileSync(join(path, ".forge", "state.json"), "utf8"),
		);

		return (
			typeof journal === "object" &&
			journal !== null &&
			"command" in journal &&
			Array.isArray(journal.command) &&
			journal.command[0] === "create"
		);
	} catch {
		return false;
	}
}

export function occupiedTargetIssue(path: string): string | undefined {
	const entries = readEntries(path);
	if (entries === "missing") return;

	const target =
		normalize(path) === "." ? "The current directory" : `"${path}"`;

	if (entries === "file")
		return `${target} is a file, so we can't create your project there. Pick another path.`;

	if (entries === "unreadable")
		return `${target} can't be read, so we can't create your project there. Pick another path.`;

	if (entries.length === 0) return;

	if (interruptedCreate(path))
		return `forge create stopped before it finished in ${target === "The current directory" ? "the current directory" : target}. Delete it and run forge create again.`;

	if (existsSync(join(path, ".forge", "manifest.json")))
		return `${target} already holds a Forge project. Run forge add or forge update inside it instead.`;

	const shown =
		entries.length > shownEntryLimit
			? [
					...entries.slice(0, shownEntryLimit),
					`${entries.length - shownEntryLimit} more`,
				]
			: entries;

	return `${target} already holds ${listAnd.format(shown)}. Pick a new or empty directory.`;
}

function pathIssue(value: unknown) {
	const result = Schema.decodeUnknownResult(pathSchema)(value);
	if (Result.isFailure(result))
		return (
			formatSchemaError(result.failure)[0]?.message ??
			"You need to provide a valid path."
		);

	return occupiedTargetIssue(result.success);
}

const pathStep = defineStep<string>({
	id: "path",
	group: "project",
	schema: pathSchema,
	configKey: "path",

	dependencies: ["name"],

	shouldRun: () => true,

	validate(value) {
		const issue = pathIssue(value);
		if (issue === undefined) return;

		log.error(issue);
		process.exit(1);
	},

	async execute(config, interactive) {
		const slug = config.slug ?? "my-app";
		if (!interactive) {
			const value = config.path ?? `./${slug}`;

			const result = Schema.decodeResult(pathSchema)(value);
			if (Result.isFailure(result)) return SKIP;

			const issue = occupiedTargetIssue(result.success);
			if (issue !== undefined) {
				log.error(issue);
				process.exit(1);
			}

			return result.success;
		}

		const defaultValue = `./${slug}`;

		const path = await text({
			message: "Where do you want us to create your project?",
			defaultValue,
			placeholder: defaultValue,
			validate: (value) => pathIssue(value || defaultValue),
		});

		if (isCancel(path)) cancel();

		return path;
	},
});

export default pathStep;
