const LINE_WIDTH = 80;

const TAB_WIDTH = 2;

export interface FormatJsonOptions {
	readonly compact?: boolean;
}

export interface JsonLayout {
	readonly compact: boolean;
	readonly eol: string;
	readonly unit: string;
}

export function formatJson(
	value: unknown,
	options?: FormatJsonOptions,
): string {
	const layout: JsonLayout = {
		compact: options?.compact ?? true,
		eol: "\n",
		unit: "  ",
	};

	return `${formatJsonValue(value, "", 0, layout)}\n`;
}

export function indentWidth(indent: string): number {
	let width = 0;
	for (const char of indent) width += char === "\t" ? TAB_WIDTH : 1;
	return width;
}

export function formatJsonValue(
	value: unknown,
	indent: string,
	column: number,
	layout: JsonLayout,
	trailingWidth = 0,
): string {
	if (value === null) return "null";
	if (typeof value === "boolean") return String(value);
	if (typeof value === "number") return serializeNumber(value);
	if (typeof value === "string") return JSON.stringify(value);

	if (Array.isArray(value))
		return serializeArray(value, indent, column, layout, trailingWidth);

	if (isJsonObject(value))
		return serializeObject(value, indent, column, layout, trailingWidth);

	return "null";
}

function serializeArray(
	arr: unknown[],
	indent: string,
	column: number,
	layout: JsonLayout,
	trailingWidth: number,
): string {
	if (arr.length === 0) return "[]";

	if (layout.compact) {
		const inlined = compactArray(arr);
		if (column + inlined.length + trailingWidth <= LINE_WIDTH) return inlined;
	}

	const inner = `${indent}${layout.unit}`;
	const items = arr.map(
		(item, index) =>
			`${inner}${formatJsonValue(item, inner, indentWidth(inner), layout, index < arr.length - 1 ? 1 : 0)}`,
	);

	return `[${layout.eol}${items.join(`,${layout.eol}`)}${layout.eol}${indent}]`;
}

function serializeObject(
	obj: Record<string, unknown>,
	indent: string,
	column: number,
	layout: JsonLayout,
	trailingWidth: number,
): string {
	const keys = Object.keys(obj).filter((key) => obj[key] !== undefined);
	if (keys.length === 0) return "{}";

	if (layout.compact) {
		const inlined = compactObject(obj);
		if (column + inlined.length + trailingWidth <= LINE_WIDTH) return inlined;
	}

	const inner = `${indent}${layout.unit}`;
	const entries = keys.map((key, index) => {
		const prefix = `${JSON.stringify(key)}: `;
		const col = indentWidth(inner) + prefix.length;
		return `${inner}${prefix}${formatJsonValue(obj[key], inner, col, layout, index < keys.length - 1 ? 1 : 0)}`;
	});

	return `{${layout.eol}${entries.join(`,${layout.eol}`)}${layout.eol}${indent}}`;
}

function compactArray(arr: unknown[]): string {
	return `[${arr.map(formatJsonInline).join(", ")}]`;
}

function compactObject(obj: Record<string, unknown>): string {
	const keys = Object.keys(obj).filter((key) => obj[key] !== undefined);
	if (keys.length === 0) return "{}";

	const entries = keys.map(
		(key) => `${JSON.stringify(key)}: ${formatJsonInline(obj[key])}`,
	);

	return `{ ${entries.join(", ")} }`;
}

export function formatJsonInline(value: unknown): string {
	if (value === null) return "null";
	if (typeof value === "boolean") return String(value);
	if (typeof value === "number") return serializeNumber(value);
	if (typeof value === "string") return JSON.stringify(value);
	if (Array.isArray(value)) return compactArray(value);
	if (isJsonObject(value)) return compactObject(value);

	return "null";
}

function serializeNumber(value: number): string {
	if (!Number.isFinite(value))
		throw new RangeError(`JSON Number Must Be Finite: ${value}`);

	return String(value);
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
