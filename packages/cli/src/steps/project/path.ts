import {
	existsSync,
	lstatSync,
	readdirSync,
	readFileSync,
	statSync,
} from "node:fs";
import { join, normalize } from "node:path";
import { projectPathIssue } from "@ryuugg/generators";
import { fail } from "../../outcome";
import { text } from "../../prompt";
import { listAnd } from "../../utils/list";
import { defineStep } from "../types";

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

function pathIssue(value: string) {
	return projectPathIssue(value) ?? occupiedTargetIssue(value);
}

const pathStep = defineStep<string>({
	id: "path",
	group: "project",
	configKey: "path",

	dependencies: ["name"],

	shouldRun: () => true,

	validate(value) {
		const issue =
			typeof value === "string" ? occupiedTargetIssue(value) : undefined;

		if (issue !== undefined) fail(issue);
	},

	async execute(config) {
		const defaultValue = `./${config.slug ?? "my-app"}`;
		const path = await text({
			message: "Where do you want us to create your project?",
			defaultValue,
			placeholder: defaultValue,
			validate: (value) => pathIssue(value?.trim() || defaultValue),
		});

		return path.trim() || defaultValue;
	},
});

export default pathStep;
