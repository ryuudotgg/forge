import { log } from "@clack/prompts";
import {
	type CatalogEntry,
	type CatalogKind,
	loadDefinitionRegistry,
	matchQuery,
} from "@ryuugg/generators";
import color from "picocolors";
import { listOr } from "../utils/list";
import { addonSummary, importedEntry } from "./import-addon";
import { guardDiscovery } from "./lifecycle";

const groupOrder: ReadonlyArray<readonly [CatalogKind, string]> = [
	["framework", "Frameworks"],
	["template", "Templates"],
	["addon", "Addons"],
];

const catalogKinds = groupOrder.map(([kind]) => kind).sort();

export interface ListOptions {
	readonly kind?: CatalogKind;
	readonly query: string;
}

export function parseCatalogKind(
	value: string | boolean | string[] | undefined,
): CatalogKind | undefined {
	if (value === undefined) return undefined;

	const kind = catalogKinds.find((candidate) => candidate === value);
	if (kind !== undefined) return kind;

	throw new Error(
		`${String(value)} isn't a catalog kind. Use ${listOr.format(catalogKinds)}.`,
	);
}

export function selectListEntries(
	entries: ReadonlyArray<CatalogEntry>,
	options: ListOptions,
) {
	return entries.filter(
		(entry) =>
			!entry.hidden &&
			(options.kind === undefined || entry.kind === options.kind) &&
			matchQuery(entry, options.query),
	);
}

export function buildJsonEntry(entry: CatalogEntry) {
	const common = {
		id: entry.id,
		kind: entry.kind,
		name: entry.name,
		source: entry.source,
		summary: entry.summary,
		description: entry.description,
		keywords: entry.keywords,
		experimental: entry.experimental,
		available: entry.available,
	};

	if (entry.kind === "addon")
		return {
			...common,
			category: entry.category,
			targetMode: entry.targetMode,
			capabilities: entry.capabilities ?? [],
			frameworks: entry.frameworks ?? [],
			requiredSlots: entry.requiredSlots ?? [],
		};

	if (entry.kind === "framework")
		return {
			...common,
			category: entry.category,
			slots: entry.slots,
		};

	return {
		...common,
		category: entry.category,
		framework: entry.framework,
		version: entry.version,
	};
}

export function buildListEnvelope(
	entries: ReadonlyArray<CatalogEntry>,
	options: ListOptions,
) {
	return {
		forgeListVersion: 1,
		entries: selectListEntries(entries, options).map(buildJsonEntry),
	};
}

interface ColumnWidths {
	readonly id: number;
	readonly name: number;
}

function displayName(entry: CatalogEntry) {
	return `${entry.name}${entry.experimental ? " (experimental)" : ""}`;
}

function formatRow(entry: CatalogEntry, widths: ColumnWidths, summary: string) {
	const name = displayName(entry);
	const namePadding = " ".repeat(widths.name - name.length + 2);
	const idPadding = " ".repeat(widths.id - entry.id.length + 2);
	return `  ${color.bold(name)}${namePadding}${color.dim(entry.id)}${idPadding}${summary}`;
}

export function buildListOutput(
	entries: ReadonlyArray<CatalogEntry>,
	options: ListOptions,
	imported: readonly string[] = [],
) {
	const selected = selectListEntries(entries, options);
	const sections: string[] = [];
	const widths = {
		id: Math.max(0, ...selected.map((entry) => entry.id.length)),
		name: Math.max(0, ...selected.map((entry) => displayName(entry).length)),
	};

	for (const [kind, title] of groupOrder) {
		const rows = selected.filter(
			(entry) => entry.available && entry.kind === kind,
		);

		if (rows.length === 0) continue;

		sections.push(
			[
				color.bold(color.cyan(title)),
				...rows.map((entry) => formatRow(entry, widths, entry.summary)),
			].join("\n"),
		);
	}

	const announced = selected.filter((entry) => !entry.available);
	if (announced.length > 0)
		sections.push(
			color.dim(
				[
					color.bold(color.cyan("Coming Soon")),
					...announced.map((entry) =>
						formatRow(entry, widths, color.dim(`[${entry.kind}]`)),
					),
				].join("\n"),
			),
		);

	if (imported.length)
		sections.push(["Imported addons", ...imported].join("\n"));

	const count = selected.length + imported.length;
	const noun = count === 1 ? "entry" : "entries";
	sections.push(`${count} ${noun}. Run forge info <id> for details.`);

	return `${sections.join("\n\n")}\n`;
}

export async function runList(
	query: string | undefined,
	values: Record<string, string | boolean | string[] | undefined>,
) {
	const installed = await guardDiscovery(".");
	const { catalog } = loadDefinitionRegistry();

	const options = {
		kind: parseCatalogKind(values.kind),
		query: query ?? "",
	};

	const imported = installed.filter(
		(addon) =>
			(options.kind === undefined || options.kind === "addon") &&
			addon.name.includes(options.query.toLowerCase()),
	);

	if (values.json === true) {
		const envelope = buildListEnvelope(catalog, options);
		console.log(
			JSON.stringify(
				{
					...envelope,
					entries: [...envelope.entries, ...imported.map(importedEntry)],
				},
				null,
				"\t",
			),
		);

		return;
	}

	log.message(buildListOutput(catalog, options, imported.map(addonSummary)));
}
