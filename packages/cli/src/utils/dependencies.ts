import { basename } from "node:path";
import { parseJsonDocument } from "@ryuugg/core";

const packageJsonSections = [
	"dependencies",
	"devDependencies",
	"optionalDependencies",
	"peerDependencies",
	"overrides",
	"resolutions",
	"catalog",
	"catalogs",
];

const workspaceYamlBlocks = new Set(["catalog", "catalogs", "overrides"]);

const yamlPair =
	/^( *)("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s:#][^:#]*?)\s*:(?:\s+(.*))?$/;

const fingerprints: Readonly<Record<string, (raw: string) => string>> = {
	"package.json": packageJsonFingerprint,
	"pnpm-workspace.yaml": workspaceYamlFingerprint,
};

export function tracksDependencies(path: string): boolean {
	return Object.hasOwn(fingerprints, basename(path));
}

export function dependencyFingerprint(path: string, raw: string): string {
	return fingerprints[basename(path)]?.(raw) ?? raw;
}

function packageJsonFingerprint(raw: string): string {
	const value = parseJsonDocument(raw, "json")?.value;
	if (value === undefined) return raw;

	const workspaces = record(value.workspaces);
	const pnpm = record(value.pnpm);
	const sections = {
		...Object.fromEntries(
			packageJsonSections.map((name) => [name, value[name]]),
		),
		pnpmOverrides: pnpm?.overrides,
		workspaceCatalog: workspaces?.catalog,
		workspaceCatalogs: workspaces?.catalogs,
	};

	return JSON.stringify(canonical(sections)) ?? "";
}

function workspaceYamlFingerprint(raw: string): string {
	const entries: string[] = [];

	let parents: Array<{ readonly depth: number; readonly key: string }> = [];
	for (const line of raw.split(/\r?\n/)) {
		const pair = yamlPair.exec(line);
		if (pair === null) continue;

		const depth = pair[1]?.length ?? 0;
		const key = unquote(pair[2] ?? "");
		const value = scalar(pair[3] ?? "");

		parents = parents.filter((parent) => parent.depth < depth);

		const path = [...parents.map((parent) => parent.key), key];
		if (value === "") {
			parents.push({ depth, key });
			continue;
		}

		if (!workspaceYamlBlocks.has(path[0] ?? "")) continue;

		const flow = /^\{(.*)\}$/.exec(value)?.[1];
		if (flow === undefined || /[{}[\]]/.test(flow)) {
			entries.push(`${path.join("/")}=${value.replace(/\s+/g, " ")}`);
			continue;
		}

		for (const item of flow.split(",")) {
			const separator = item.search(/:(?:\s|$)/);
			const name = (separator === -1 ? item : item.slice(0, separator)).trim();
			const version = separator === -1 ? "" : item.slice(separator + 1).trim();
			if (name !== "")
				entries.push(
					`${[...path, unquote(name)].join("/")}=${unquote(version)}`,
				);
		}
	}

	return entries.sort().join("\n");
}

function scalar(value: string): string {
	const quoted = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')/.exec(value);
	return quoted?.[1] === undefined
		? value.replace(/(?:^|\s+)#.*$/, "").trim()
		: unquote(quoted[1]);
}

function unquote(value: string): string {
	return /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value;
}

function canonical(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(canonical);

	const entries = record(value);
	if (entries === undefined) return value;

	const kept = Object.keys(entries)
		.sort()
		.flatMap((key) => {
			const nested = canonical(entries[key]);
			return nested === undefined ? [] : [[key, nested]];
		});

	return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

function record(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value))
		: undefined;
}
