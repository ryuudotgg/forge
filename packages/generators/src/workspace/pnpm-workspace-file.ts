import type { WorkspaceCatalogEntry } from "@ryuugg/core";
import { Option, Schema } from "effect";
import {
	type CatalogGroup,
	catalogGroupOf,
	catalogGroups,
	catalogNames,
} from "../versions";

export interface PnpmWorkspace {
	readonly offlineScripts?: boolean;
	readonly packages: ReadonlyArray<string>;
	readonly catalog: ReadonlyArray<WorkspaceCatalogEntry>;
	readonly allowBuilds: ReadonlyArray<string>;
	readonly overrides: Readonly<Record<string, string>>;
}

const catalogOrder: ReadonlyArray<string> = catalogGroups.map(
	(group) => catalogNames[group],
);

function quote(name: string): string {
	return /^[A-Za-z0-9._-]+$/.test(name) ? name : `"${name}"`;
}

const decodeDoubleQuoted = Schema.decodeUnknownOption(
	Schema.fromJsonString(Schema.String),
);

function scalar(value: string): string {
	return /^(?:[~^]\d[0-9A-Za-z.+-]*|\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?)$/.test(
		value,
	)
		? value
		: JSON.stringify(value);
}

function unquote(value: string): string {
	if (/^".*"$/.test(value))
		return Option.getOrElse(decodeDoubleQuoted(value), () =>
			value.slice(1, -1),
		);

	return /^'.*'$/.test(value)
		? value.slice(1, -1).replaceAll("''", "'")
		: value;
}

function byName(
	left: WorkspaceCatalogEntry,
	right: WorkspaceCatalogEntry,
): number {
	return left.name.localeCompare(right.name);
}

function rank(order: ReadonlyArray<string>, value: string | undefined): number {
	const index = value === undefined ? -1 : order.indexOf(value);
	return index === -1 ? order.length : index;
}

function groupedLines(entries: ReadonlyArray<WorkspaceCatalogEntry>): string[] {
	const groups = new Map<CatalogGroup | undefined, WorkspaceCatalogEntry[]>();
	for (const entry of entries) {
		const group = catalogGroupOf(entry.name);
		groups.set(group, [...(groups.get(group) ?? []), entry]);
	}

	return [...groups.entries()]
		.sort(
			([left], [right]) =>
				rank(catalogGroups, left) - rank(catalogGroups, right),
		)
		.flatMap(([group, members], index) => [
			...(index === 0 ? [] : [""]),
			...(group === undefined ? [] : [`  # ${group}`]),
			...members
				.sort(byName)
				.map((entry) => `  ${quote(entry.name)}: ${scalar(entry.version)}`),
		]);
}

function namedLines(entries: ReadonlyArray<WorkspaceCatalogEntry>): string[] {
	const catalogs = new Map<string, WorkspaceCatalogEntry[]>();
	for (const entry of entries)
		catalogs.set(entry.catalog, [
			...(catalogs.get(entry.catalog) ?? []),
			entry,
		]);

	return [...catalogs.entries()]
		.sort(
			([left], [right]) =>
				rank(catalogOrder, left) - rank(catalogOrder, right) ||
				left.localeCompare(right),
		)
		.flatMap(([catalog, members], index) => [
			...(index === 0 ? [] : [""]),
			`  ${quote(catalog)}:`,
			...members
				.sort(byName)
				.map((entry) => `    ${quote(entry.name)}: ${scalar(entry.version)}`),
		]);
}

export function renderPnpmWorkspace(workspace: PnpmWorkspace): string {
	const flat = workspace.catalog.filter((entry) => entry.catalog === "");
	const named = workspace.catalog.filter((entry) => entry.catalog !== "");
	const overrides = Object.entries(workspace.overrides).sort(
		([left], [right]) => left.localeCompare(right),
	);

	const sections = [
		["packages:", ...workspace.packages.map((pattern) => `  - "${pattern}"`)],
		workspace.offlineScripts
			? ["verifyDepsBeforeRun: false", "pmOnFail: ignore"]
			: [],
		flat.length === 0 ? [] : ["catalog:", ...groupedLines(flat)],
		named.length === 0 ? [] : ["catalogs:", ...namedLines(named)],
		workspace.allowBuilds.length === 0
			? []
			: [
					"allowBuilds:",
					...workspace.allowBuilds.map((name) => `  ${quote(name)}: true`),
				],
		overrides.length === 0
			? []
			: [
					"overrides:",
					...overrides.map(
						([name, version]) => `  ${quote(name)}: ${scalar(version)}`,
					),
				],
	].filter((section) => section.length > 0);

	return `${sections.map((section) => section.join("\n")).join("\n\n")}\n`;
}

export function readPnpmCatalog(
	content: string,
): ReadonlyArray<WorkspaceCatalogEntry> {
	const entries: WorkspaceCatalogEntry[] = [];

	let block: "catalog" | "catalogs" | undefined;
	let catalog: string | undefined;
	for (const line of content.split("\n")) {
		if (line.trim() === "" || line.trimStart().startsWith("#")) continue;

		const indent = line.length - line.trimStart().length;
		const pair = /^\s*("[^"]*"|'[^']*'|[^:#\s][^:]*):\s*(.*?)\s*$/.exec(line);
		if (indent === 0) {
			block =
				pair?.[1] === "catalog" || pair?.[1] === "catalogs"
					? pair[1]
					: undefined;

			catalog = undefined;
			continue;
		}

		if (pair?.[1] === undefined || pair[2] === undefined) continue;

		const key = unquote(pair[1]);
		const value = unquote(pair[2]);
		if (block === "catalog" && value !== "")
			entries.push({ catalog: "", name: key, version: value });

		if (block === "catalogs" && indent === 2) catalog = key;

		if (
			block === "catalogs" &&
			indent > 2 &&
			catalog !== undefined &&
			value !== ""
		)
			entries.push({ catalog, name: key, version: value });
	}

	return entries;
}
