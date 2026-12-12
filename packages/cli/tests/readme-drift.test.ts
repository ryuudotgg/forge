import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type AnyConfigField,
	type CreateKey,
	catalog,
	createFields,
	createKeys,
} from "@ryuugg/generators";
import { describe, expect, it } from "vitest";
import { commandNames, options } from "../src/cli";
import { type SubcommandDef, subcommands } from "../src/commands/registry";
import { listAnd } from "../src/utils/list";

type Check = (readme: string) => ReadonlyArray<string>;

interface Feature {
	readonly title: string;
	readonly keys: ReadonlyArray<CreateKey>;
	readonly omit?: ReadonlyArray<string>;
}

const readmePath = new URL("../../../README.md", import.meta.url);

const features: ReadonlyArray<Feature> = [
	{ title: "Package managers", keys: ["packageManager"] },
	{ title: "Runtimes", keys: ["runtime"] },
	{ title: "Web frameworks", keys: ["web"] },
	{ title: "Mobile frameworks", keys: ["mobile"] },
	{ title: "Backends", keys: ["backend"], omit: ["self"] },
	{ title: "RPC", keys: ["rpc"] },
	{ title: "Databases", keys: ["database"] },
	{ title: "ORMs", keys: ["orm"] },
	{ title: "Database providers", keys: ["databaseProvider"] },
	{ title: "Authentication", keys: ["authentication"] },
	{ title: "Sign in methods", keys: ["authMethods"] },
	{ title: "Auth plugins", keys: ["authPlugins"] },
	{ title: "Email providers", keys: ["emailProvider"] },
	{ title: "Styling", keys: ["style", "nativeStyleFramework"] },
	{ title: "UI primitives", keys: ["uiLibrary"] },
	{ title: "Linters", keys: ["linter"] },
	{ title: "Addons", keys: ["addons"] },
];

const unlisted: ReadonlyArray<CreateKey> = ["catalogs", "platforms", "desktop"];

const alwaysWritten: ReadonlyArray<string> = ["typescript", "gitignore", "ui"];

function section(readme: string, title: string): string {
	const lines = readme.split("\n");
	const start = lines.findIndex(
		(line) => /^#{2,3} /.test(line) && line.endsWith(` ${title}`),
	);

	if (start === -1) return "";

	const depth = lines[start]?.indexOf(" ") ?? 0;
	const end = lines.findIndex(
		(line, index) =>
			index > start && /^#+ /.test(line) && line.indexOf(" ") <= depth,
	);

	return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

function tableRows(markdown: string): ReadonlyArray<ReadonlyArray<string>> {
	return markdown
		.split("\n")
		.filter((line) => line.startsWith("| ") && !line.startsWith("| ---"))
		.slice(1)
		.map((line) =>
			line
				.slice(2, -2)
				.split(" | ")
				.map((cell) => cell.trim()),
		);
}

function codes(cell: string): ReadonlyArray<string> {
	return Array.from(cell.matchAll(/`([^`]+)`/g), (match) => match[1] ?? "");
}

function difference(
	label: string,
	documented: ReadonlyArray<string>,
	actual: ReadonlyArray<string>,
): ReadonlyArray<string> {
	return [
		...actual
			.filter((value) => !documented.includes(value))
			.map((value) => `${label} leaves out ${value}`),
		...documented
			.filter((value) => !actual.includes(value))
			.map((value) => `${label} names ${value}, which the CLI does not have`),
	];
}

function commandRow([name, command]: readonly [string, SubcommandDef]) {
	const usage = command.default
		? `\`forge\` (\`${name}\`)`
		: `\`forge ${name}${command.arg === undefined ? "" : ` ${command.arg}`}\``;

	return `${usage} | ${command.description}`;
}

const checkCommands: Check = (readme) =>
	difference(
		"The commands table",
		tableRows(section(readme, "Commands")).map((row) => row.join(" | ")),
		Object.entries<SubcommandDef>(subcommands).map(commandRow),
	);

function flagCommands(cell: string): ReadonlyArray<string> {
	return cell === "Every command" ? commandNames : codes(cell);
}

const checkFlags: Check = (readme) => {
	const rows = tableRows(section(readme, "Flags"));
	const documented = rows.flatMap(([flag = ""]) =>
		codes(flag).filter((code) => code.startsWith("--")),
	);

	const mismatches = [
		...difference(
			"The flags table",
			documented,
			Object.keys(options).map((name) => `--${name}`),
		),
		...documented
			.filter((flag, index) => documented.indexOf(flag) !== index)
			.map((flag) => `The flags table lists ${flag} twice`),
	];

	for (const [flag = "", commands = "", description = ""] of rows) {
		const longs = codes(flag).filter((code) => code.startsWith("--"));
		if (longs.length !== 1)
			mismatches.push(
				`The flags table row for ${flag} needs exactly one long flag`,
			);

		const long = longs[0] ?? "";
		const name = long.slice(2);
		const option = Object.hasOwn(options, name) ? options[name] : undefined;
		if (option === undefined) continue;

		const shorts = codes(flag).filter((code) => /^-[^-]/.test(code));
		const expected = option.short === undefined ? [] : [`-${option.short}`];
		if (shorts.join() !== expected.join())
			mismatches.push(`The flags table gives ${long} the wrong short flag`);

		mismatches.push(
			...difference(
				`The ${long} row`,
				flagCommands(commands),
				Object.keys(option.appliesTo),
			),
		);

		if (
			option.configKey !== undefined &&
			!description.startsWith(`Sets \`${option.configKey}\``)
		)
			mismatches.push(
				`The ${long} row should say it sets ${option.configKey}.`,
			);
	}

	return mismatches;
};

function ids({ keys, omit = [] }: Feature): ReadonlyArray<string> {
	return keys.flatMap((key) => {
		const { choices }: AnyConfigField = createFields[key];
		return choices === undefined
			? []
			: choices.ids.filter((id) => choices.available(id) && !omit.includes(id));
	});
}

function labels(feature: Feature): ReadonlyArray<string> {
	return feature.keys.flatMap((key) => {
		const { choices }: AnyConfigField = createFields[key];
		return choices === undefined
			? []
			: ids({ ...feature, keys: [key] }).map(choices.label);
	});
}

const checkFeatures: Check = (readme) => {
	const listed = section(readme, "Features");
	const bullets = listed.split("\n").filter((line) => line.startsWith("- "));
	const offered = features.flatMap(ids).map((id) => id.toLowerCase());

	return [
		...difference(
			"The feature list",
			bullets,
			features.map(
				(feature) =>
					`- **${feature.title}**: ${listAnd.format(labels(feature))}.`,
			),
		),
		...catalog
			.filter(
				(entry) =>
					entry.kind !== "template" &&
					entry.available &&
					!entry.hidden &&
					!alwaysWritten.includes(entry.id) &&
					!offered.includes(entry.id),
			)
			.map(
				(entry) => `The feature list leaves out ${entry.name} from the catalog`,
			),
		...(listed.includes("`forge list`")
			? []
			: [
					"The feature list does not point at forge list for what is announced",
				]),
	];
};

const checks = { checkCommands, checkFlags, checkFeatures };

const backends: AnyConfigField["choices"] = createFields.backend.choices;
const announcedBackend =
	backends?.ids
		.filter((id) => !backends.available(id))
		.map(backends.label)[0] ?? "";

function plantedCopy(edit: (readme: string) => string): string {
	const directory = mkdtempSync(join(tmpdir(), "forge-readme-"));
	try {
		const copy = join(directory, "README.md");
		writeFileSync(copy, edit(readFileSync(readmePath, "utf-8")));
		return readFileSync(copy, "utf-8");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

describe("the README", () => {
	const readme = readFileSync(readmePath, "utf-8");

	it.each(Object.entries(checks))("passes %s", (_name, check) => {
		expect(check(readme)).toEqual([]);
	});

	it("gives every config choice a feature bullet or a reason to leave it out", () => {
		const covered = new Set([
			...features.flatMap(({ keys }) => keys),
			...unlisted,
		]);

		const choiceKeys = createKeys.filter(
			(key) => createFields[key].choices !== undefined,
		);

		expect(choiceKeys.filter((key) => !covered.has(key))).toEqual([]);
	});

	it.each([
		{
			check: checkCommands,
			plant: (text: string) => text.replace(/^\| `forge schema` .*\n/m, ""),
			reports: "The commands table leaves out `forge schema`",
		},
		{
			check: checkFlags,
			plant: (text: string) =>
				text.replace(
					"| `--check` |",
					"| `--force` | `update` | Overwrites. |\n| `--check` |",
				),
			reports: "The flags table names --force",
		},
		{
			check: checkFlags,
			plant: (text: string) =>
				text.replace("| `--check` | `update` |", "| `--check` | `add` |"),
			reports: "The --check row",
		},
		{
			check: checkFlags,
			plant: (text: string) =>
				text.replace("| `-h`, `--help` |", "| `-h`, `-x`, `--help` |"),
			reports: "gives --help the wrong short flag",
		},
		{
			check: checkFeatures,
			plant: (text: string) =>
				text.replace("**Backends**: ", `**Backends**: ${announcedBackend}, `),
			reports: `The feature list names - **Backends**: ${announcedBackend}`,
		},
	])("reports $reports in a planted copy", ({ check, plant, reports }) => {
		expect(check(plantedCopy(plant)).join("\n")).toContain(reports);
	});
});
