import { readFileSync } from "node:fs";
import { formatSchemaError } from "@ryuugg/core";
import {
	type ChoiceTable,
	type CreateKey,
	configField,
	createKeys,
	isCreateKey,
	type WebAppConfig,
	webAppsIssueMessage,
	webAppsSchema,
	webFrameworks,
} from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { decodeChoice } from "../cli";
import type { ParsedValues } from "../commands/registry";
import { announcedKeyIssue } from "../steps";
import { answerSchema, type PartialConfig } from "../steps/types";
import { editDistance } from "../utils/edit-distance";
import { listAnd } from "../utils/list";

export interface GivenConfig {
	readonly values: PartialConfig;
	readonly nones: ReadonlySet<CreateKey>;
}

export const emptyInput: GivenConfig = { values: {}, nones: new Set() };

export class ConfigFileRefused extends Schema.TaggedError<ConfigFileRefused>()(
	"ConfigFileRefused",
	{ issues: Schema.Array(Schema.String) },
) {}

function refuse(sentence: string): never {
	throw new Error(sentence);
}

function refuseFile(...issues: ReadonlyArray<string>): never {
	throw new ConfigFileRefused({ issues });
}

type Source = { readonly flag: string } | { readonly configKey: string };

function isNoneWord(value: unknown): boolean {
	return typeof value === "string" && value.trim().toLowerCase() === "none";
}

function choiceValue(
	table: ChoiceTable<string>,
	value: unknown,
	source: Source,
	none: boolean,
): unknown {
	if (Array.isArray(value))
		return value.map((entry: unknown, index) =>
			decodeChoice(
				table,
				entry,
				"flag" in source
					? source
					: { configKey: `${source.configKey}[${index}]` },
			),
		);

	return decodeChoice(table, value, source, none);
}

function webAppsValue(value: unknown, key: string): unknown {
	if (!Array.isArray(value)) return value;

	return value.map((app: unknown, index) => {
		if (typeof app !== "object" || app === null || !("framework" in app))
			return app;

		return {
			...app,
			framework: decodeChoice(webFrameworks, app.framework, {
				configKey: `${key}[${index}].framework`,
			}),
		};
	});
}

const trimmedKeys = new Set<CreateKey>(["name", "slug", "path", "webName"]);

function spelled(key: CreateKey, value: unknown, source: Source): unknown {
	const { choices, none } = configField(key);
	if (key === "webApps") return webAppsValue(value, key);
	if (choices !== undefined)
		return choiceValue(choices, value, source, none === "word");

	return typeof value === "string" && trimmedKeys.has(key)
		? value.trim()
		: value;
}

function decoded(
	raw: Readonly<Record<string, unknown>>,
	nones: ReadonlySet<CreateKey>,
	refuseIssues: (issues: ReadonlyArray<string>) => never,
): GivenConfig {
	const result = Schema.decodeResult(answerSchema)(raw, {
		onExcessProperty: "error",
	});

	if (Result.isFailure(result))
		refuseIssues(
			formatSchemaError(result.failure, raw).map(({ path, message }) =>
				path.length === 0
					? message
					: `${JSON.stringify(path.map(String).join("."))}: ${message}`,
			),
		);

	return { values: { ...result.success }, nones };
}

function unknownKeyIssue(key: string): string {
	const announced = announcedKeyIssue(key);
	if (announced !== undefined) return announced;

	const flagged = createKeys.find((candidate) => {
		const { flag } = configField(candidate);
		return flag !== undefined && flag.negated !== true && flag.name === key;
	});

	const suggestion =
		flagged ??
		createKeys.reduce((closest, candidate) =>
			editDistance(key.toLowerCase(), candidate.toLowerCase()) <
			editDistance(key.toLowerCase(), closest.toLowerCase())
				? candidate
				: closest,
		);

	return `Your config file sets ${JSON.stringify(key)}, which isn't a setting. Did you mean ${JSON.stringify(suggestion)}?`;
}

export function readConfigFile(
	path: string,
	flags: GivenConfig = emptyInput,
): GivenConfig {
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(path, "utf-8"));
	} catch {
		refuseFile(`We couldn't read or parse the config file at "${path}".`);
	}

	const record = Schema.decodeUnknownResult(
		Schema.Record(Schema.String, Schema.Unknown),
	)(parsed);

	if (Result.isFailure(record))
		refuseFile("Your config file needs to hold a JSON object of settings.");

	return readConfigRecord(record.success, flags);
}

export function readConfigRecord(
	record: Readonly<Record<string, unknown>>,
	flags: GivenConfig = emptyInput,
): GivenConfig {
	const unknownKeys = Object.keys(record).filter(
		(key) => key !== "$schema" && !isCreateKey(key),
	);

	if (unknownKeys.length !== 0) refuseFile(...unknownKeys.map(unknownKeyIssue));

	const raw: Record<string, unknown> = {};
	const nones = new Set<CreateKey>();
	for (const key of createKeys) {
		const value = record[key];
		if (
			value === undefined ||
			flags.nones.has(key) ||
			flags.values[key] !== undefined
		)
			continue;

		const { none } = configField(key);
		if (
			(none === "word" && isNoneWord(value)) ||
			(none === "empty" && Array.isArray(value) && value.length === 0)
		) {
			nones.add(key);
			continue;
		}

		raw[key] = spelled(key, value, { configKey: key });
	}

	return decoded(raw, nones, (issues) => refuseFile(...issues));
}

const clientSuffix = "+client";
function webFlagApps(entries: ReadonlyArray<string>): Record<string, unknown> {
	const primaries: string[] = [];
	const apps: WebAppConfig[] = [];
	for (const entry of entries) {
		if (entry === "") refuse("--web needs a framework, like --web nextjs.");

		const separator = entry.indexOf("=");
		if (separator === -1) {
			if (entry.endsWith(clientSuffix))
				refuse(
					`Only a named web app can be an API client, like admin=${entry}.`,
				);

			primaries.push(entry);
			continue;
		}

		const name = entry.slice(0, separator);
		if (name === "")
			refuse(
				`--web ${entry} needs a web app name before the equals sign, like admin${entry}.`,
			);

		const value = entry.slice(separator + 1);
		const client = value.endsWith(clientSuffix);
		const framework = client ? value.slice(0, -clientSuffix.length) : value;
		if (framework === "")
			refuse(
				`--web ${entry} needs a framework after the equals sign, like ${name}=nextjs.`,
			);

		apps.push({
			name,
			framework: decodeChoice(webFrameworks, framework, { flag: "--web" }),
			...(client ? { client: true } : {}),
		});
	}

	if (primaries.length > 1)
		refuse(
			`--web takes one bare framework for the primary web app, but got ${listAnd.format(primaries)}. Name the others, like admin=${primaries[1]}.`,
		);

	const [primary] = primaries;
	const result = Schema.decodeResult(webAppsSchema)(apps);
	if (Result.isFailure(result)) refuse(webAppsIssueMessage(result.failure));

	return {
		...(primary === undefined
			? {}
			: { web: decodeChoice(webFrameworks, primary, { flag: "--web" }) }),
		...(result.success.length === 0 ? {} : { webApps: result.success }),
	};
}

export function readFlags(values: ParsedValues): GivenConfig {
	const raw: Record<string, unknown> = {};
	const nones = new Set<CreateKey>();
	for (const key of createKeys) {
		const { flag, none } = configField(key);
		const value = flag === undefined ? undefined : values[flag.name];
		if (flag === undefined || value === undefined) continue;

		if (flag.negated === true) {
			if (value === true) raw[key] = false;
			continue;
		}

		if (key === "web") {
			if (typeof value === "boolean")
				refuse(
					"CLI Args Invalid: web must contain frameworks or name=framework entries.",
				);

			Object.assign(
				raw,
				webFlagApps(typeof value === "string" ? [value] : value),
			);

			continue;
		}

		if (none === "word" && isNoneWord(value)) {
			nones.add(key);
			continue;
		}

		raw[key] = spelled(key, value, { flag: `--${flag.name}` });
	}

	return decoded(raw, nones, (issues) => refuse(issues.join(" ")));
}

export function overlay(base: GivenConfig, top: GivenConfig): GivenConfig {
	const values: PartialConfig = { ...base.values, ...top.values };
	const nones = new Set<CreateKey>();
	for (const key of base.nones)
		if (top.values[key] === undefined) nones.add(key);

	for (const key of top.nones) {
		nones.add(key);
		delete values[key];
	}

	return { values, nones };
}
