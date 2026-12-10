import {
	formatJsonInline,
	formatJsonValue,
	indentWidth,
	type JsonLayout,
} from "../format/json";
import { isPlainObject, jsonEqual } from "./json";

export type JsonDialect = "json" | "jsonc";

export const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

interface Span {
	readonly start: number;
	readonly end: number;
}

interface Entry extends Span {
	readonly comma: number | undefined;
	readonly value: JsonNode;
}

interface JsonMember extends Entry {
	readonly key: string;
}

interface ObjectNode extends Span {
	readonly kind: "object";
	readonly members: ReadonlyArray<JsonMember>;
}

interface ArrayNode extends Span {
	readonly kind: "array";
	readonly items: ReadonlyArray<Entry>;
}

type JsonNode = ObjectNode | ArrayNode | (Span & { readonly kind: "scalar" });

export interface JsonDocument {
	readonly comments: boolean;
	readonly dialect: JsonDialect;
	readonly root: ObjectNode;
	readonly text: string;
	readonly value: Record<string, unknown>;
}

interface Parsed {
	readonly node: JsonNode;
	readonly value: unknown;
}

interface Edit extends Span {
	readonly text: string;
}

type RenderEntry = (multiline: boolean, indent: string) => string;

const scalarPattern =
	/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

class JsonSyntaxError extends Error {}

export function jsonDialect(path: string): JsonDialect {
	return path.slice(path.lastIndexOf("/") + 1) === "package.json"
		? "json"
		: "jsonc";
}

export function parseJsonDocument(
	source: string,
	dialect: JsonDialect,
): JsonDocument | undefined {
	const text = source;
	let index = 0;
	let comments = false;

	const fail = (): never => {
		throw new JsonSyntaxError();
	};

	const skip = () => {
		for (;;) {
			const char = text[index];
			if (char === " " || char === "\t" || char === "\n" || char === "\r") {
				index++;
				continue;
			}

			if (dialect === "jsonc" && char === "/" && text[index + 1] === "/") {
				comments = true;
				const end = text.slice(index).search(/[\r\n]/);
				index = end === -1 ? text.length : index + end;
				continue;
			}

			if (dialect === "jsonc" && char === "/" && text[index + 1] === "*") {
				comments = true;
				const end = text.indexOf("*/", index + 2);
				if (end === -1) fail();

				index = end + 2;
				continue;
			}

			return;
		}
	};

	const match = (pattern: RegExp): string => {
		pattern.lastIndex = index;
		const found = pattern.exec(text);
		if (found === null) return fail();

		index = pattern.lastIndex;
		return found[0];
	};

	const parseString = (): string => {
		const start = index++;
		while (index < text.length && text[index] !== '"')
			index += text[index] === "\\" ? 2 : 1;

		if (index >= text.length) fail();

		const decoded: unknown = JSON.parse(text.slice(start, ++index));
		return typeof decoded === "string" ? decoded : fail();
	};

	const separator = (close: string) => {
		skip();
		const comma = text[index] === "," ? index++ : undefined;

		skip();
		if (comma === undefined && text[index] !== close) fail();
		if (comma !== undefined && text[index] === close && dialect === "json")
			fail();

		return comma;
	};

	const parseObject = (): Parsed => {
		const start = index++;
		const members: JsonMember[] = [];
		const entries: Array<[string, unknown]> = [];

		skip();

		while (text[index] !== "}") {
			if (text[index] !== '"') fail();

			const keyStart = index;
			const key = parseString();

			skip();
			if (text[index++] !== ":") fail();

			const parsed = parseValue();
			const comma = separator("}");

			members.push({
				comma,
				end: parsed.node.end,
				key,
				start: keyStart,
				value: parsed.node,
			});

			entries.push([key, parsed.value]);
		}

		index++;

		return {
			node: { end: index, kind: "object", members, start },
			value: Object.fromEntries(entries),
		};
	};

	const parseArray = (): Parsed => {
		const start = index++;
		const items: Entry[] = [];
		const values: unknown[] = [];

		skip();

		while (text[index] !== "]") {
			const parsed = parseValue();
			const comma = separator("]");

			items.push({
				comma,
				end: parsed.node.end,
				start: parsed.node.start,
				value: parsed.node,
			});

			values.push(parsed.value);
		}

		index++;
		return { node: { end: index, items, kind: "array", start }, value: values };
	};

	const parseValue = (): Parsed => {
		skip();
		const start = index;
		const char = text[index];
		if (char === "{") return parseObject();
		if (char === "[") return parseArray();
		if (char === '"') {
			const value = parseString();
			return { node: { end: index, kind: "scalar", start }, value };
		}

		const value: unknown = JSON.parse(match(scalarPattern));
		return { node: { end: index, kind: "scalar", start }, value };
	};

	try {
		const parsed = parseValue();

		skip();
		if (index !== text.length) fail();
		if (parsed.node.kind !== "object" || !isPlainObject(parsed.value))
			return undefined;

		return { comments, dialect, root: parsed.node, text, value: parsed.value };
	} catch (error) {
		if (
			error instanceof JsonSyntaxError ||
			error instanceof SyntaxError ||
			error instanceof RangeError
		)
			return undefined;

		throw error;
	}
}

export function editJsonDocument(
	document: JsonDocument,
	target: Record<string, unknown>,
	compact: boolean,
): string {
	const { text } = document;
	if (jsonEqual(document.value, target)) return text;

	const edits: Edit[] = [];

	const lineStart = (position: number) =>
		Math.max(
			text.lastIndexOf("\n", position - 1),
			text.lastIndexOf("\r", position - 1),
		) + 1;

	const lineEnd = (position: number) => {
		const found = text.slice(position).search(/[\r\n]/);
		return found === -1 ? text.length : position + found;
	};

	const leadingIndent = (position: number) => {
		const prefix = text.slice(lineStart(position), position);
		return /^[ \t]*$/.test(prefix) ? prefix : undefined;
	};

	const rootIndent = document.root.members
		.map((member) => leadingIndent(member.start))
		.find((indent) => indent !== undefined && indent !== "");

	const layout: JsonLayout = {
		compact,
		eol: lineEnding(text),
		unit: rootIndent ?? "  ",
	};

	const skipSpaces = (position: number) => {
		let cursor = position;
		while (text[cursor] === " " || text[cursor] === "\t") cursor++;
		return cursor;
	};

	const afterBlockComments = (position: number) => {
		let last = position;
		for (;;) {
			const cursor = skipSpaces(last);
			const close = text.startsWith("/*", cursor)
				? text.indexOf("*/", cursor + 2)
				: -1;

			if (close === -1 || /[\r\n]/.test(text.slice(cursor, close))) return last;

			last = close + 2;
		}
	};

	const restOfLine = (position: number) => {
		let cursor = skipSpaces(afterBlockComments(position));
		if (text.startsWith("//", cursor)) cursor = lineEnd(cursor);
		return cursor === lineEnd(cursor) ? cursor : undefined;
	};

	const afterLine = (position: number) => {
		const end = restOfLine(position);
		if (end === undefined) return undefined;
		if (text.startsWith("\r\n", end)) return end + 2;

		return end === text.length ? end : end + 1;
	};

	const multiline = (node: Span) =>
		/[\r\n]/.test(text.slice(node.start, node.end));

	const entryIndent = (
		node: Span,
		entries: ReadonlyArray<Entry>,
		ownIndent: string,
	) => {
		if (multiline(node))
			for (const entry of entries) {
				const indent = leadingIndent(entry.start);
				if (indent !== undefined) return indent;
			}

		return `${ownIndent}${layout.unit}`;
	};

	const ownLineIndent = (spread: boolean, entry: Entry, fallback: string) =>
		spread ? (leadingIndent(entry.start) ?? fallback) : fallback;

	const holdsComments = (node: Span, entries: ReadonlyArray<Entry>) => {
		let gapStart = node.start + 1;
		for (const entry of [...entries, { start: node.end - 1, end: node.end }]) {
			if (text.slice(gapStart, entry.start).includes("/")) return true;
			gapStart = entry.end;
		}

		return false;
	};

	const replaceValue = (node: JsonNode, value: unknown, indent: string) =>
		edits.push({
			end: node.end,
			start: node.start,
			text: formatJsonValue(
				value,
				indent,
				indentWidth(text.slice(lineStart(node.start), node.start)),
				layout,
			),
		});

	const splice = (
		node: Span,
		entries: ReadonlyArray<Entry>,
		survivors: ReadonlySet<Entry>,
		blocks: ReadonlyMap<Entry | undefined, ReadonlyArray<RenderEntry>>,
		indent: string,
	) => {
		const spread = multiline(node);
		const trailingComma = entries.at(-1)?.comma !== undefined;
		const lastSurvivor = entries.findLast((entry) => survivors.has(entry));

		for (const entry of entries) {
			if (survivors.has(entry)) continue;

			const tail = entry.comma === undefined ? entry.end : entry.comma + 1;
			const end = afterLine(tail);
			if (
				spread &&
				leadingIndent(entry.start) !== undefined &&
				end !== undefined
			) {
				const comment = skipSpaces(tail);
				const commented = comment < lineEnd(comment);
				edits.push({
					end: commented ? comment : end,
					start: commented ? entry.start : lineStart(entry.start),
					text: "",
				});

				continue;
			}

			let inlineEnd = tail;
			while (
				entry.comma !== undefined &&
				(text[inlineEnd] === " " || text[inlineEnd] === "\t")
			)
				inlineEnd++;

			edits.push({ end: inlineEnd, start: entry.start, text: "" });
		}

		if (
			lastSurvivor?.comma !== undefined &&
			!blocks.has(lastSurvivor) &&
			!trailingComma
		) {
			const following = entries[entries.indexOf(lastSurvivor) + 1];

			let end = lastSurvivor.comma + 1;
			while (text[end] === " " || text[end] === "\t") end++;

			edits.push({
				end: end === following?.start ? end : lastSurvivor.comma + 1,
				start: lastSurvivor.comma,
				text: "",
			});
		}

		for (const [after, renders] of blocks) {
			const closes = after === lastSurvivor ? trailingComma : true;
			const rendered = renders.map((render, index) => {
				const body = render(spread, indent);
				const comma = index < renders.length - 1 || closes ? "," : "";
				return spread
					? `${layout.eol}${indent}${body}${comma}`
					: ` ${body}${comma}`;
			});

			const tail =
				after === undefined
					? node.start + 1
					: after.comma === undefined
						? after.end
						: after.comma + 1;

			if (after === undefined && !spread && lastSurvivor !== undefined) {
				let at = tail;
				while (text[at] === " " || text[at] === "\t") at++;

				edits.push({
					end: at,
					start: at,
					text: renders.map((render) => `${render(false, indent)}, `).join(""),
				});

				continue;
			}

			const at = spread ? (restOfLine(tail) ?? tail) : afterBlockComments(tail);

			if (after !== undefined && after.comma === undefined)
				edits.push({ end: after.end, start: after.end, text: "," });

			edits.push({ end: at, start: at, text: rendered.join("") });
		}
	};

	const renderValue =
		(value: unknown, prefix = ""): RenderEntry =>
		(multiline, indent) =>
			`${prefix}${
				multiline
					? formatJsonValue(
							value,
							indent,
							indentWidth(indent) + prefix.length,
							layout,
						)
					: formatJsonInline(value)
			}`;

	const editValue = (
		node: JsonNode,
		current: unknown,
		next: unknown,
		indent: string,
	) => {
		if (jsonEqual(current, next)) return;
		if (node.kind === "object" && isPlainObject(current) && isPlainObject(next))
			editObject(node, current, next, indent);
		else if (
			node.kind === "array" &&
			Array.isArray(current) &&
			Array.isArray(next)
		)
			editArray(node, current, next, indent);
		else replaceValue(node, next, indent);
	};

	const editObject = (
		node: ObjectNode,
		current: Record<string, unknown>,
		next: Record<string, unknown>,
		ownIndent: string,
	): void => {
		const live = new Map(node.members.map((member) => [member.key, member]));
		const survivors = new Set<Entry>(
			node.members.filter(
				(member) =>
					live.get(member.key) === member &&
					Object.hasOwn(next, member.key) &&
					next[member.key] !== undefined,
			),
		);

		if (
			survivors.size === 0 &&
			!multiline(node) &&
			!holdsComments(node, node.members)
		) {
			replaceValue(node, next, ownIndent);
			return;
		}

		const spread = multiline(node);
		const indent = entryIndent(node, node.members, ownIndent);
		for (const member of node.members)
			if (survivors.has(member))
				editValue(
					member.value,
					current[member.key],
					next[member.key],
					ownLineIndent(spread, member, indent),
				);

		const blocks = new Map<Entry | undefined, RenderEntry[]>();

		let anchor: Entry | undefined;
		for (const [key, value] of Object.entries(next)) {
			const member = live.get(key);
			if (member !== undefined && survivors.has(member)) {
				anchor = member;
				continue;
			}

			if (value === undefined) continue;

			const block = blocks.get(anchor) ?? [];
			block.push(renderValue(value, `${JSON.stringify(key)}: `));
			blocks.set(anchor, block);
		}

		splice(node, node.members, survivors, blocks, indent);
	};

	const editArray = (
		node: ArrayNode,
		current: ReadonlyArray<unknown>,
		next: ReadonlyArray<unknown>,
		ownIndent: string,
	): void => {
		const spread = multiline(node);
		const indent = entryIndent(node, node.items, ownIndent);
		if (current.length === next.length) {
			for (const [index, item] of node.items.entries())
				editValue(
					item.value,
					current[index],
					next[index],
					ownLineIndent(spread, item, indent),
				);

			return;
		}

		const matches = commonSubsequence(current, next);
		const survivors = new Set<Entry>();
		const blocks = new Map<Entry | undefined, RenderEntry[]>();

		let anchor: Entry | undefined;
		for (const [index, value] of next.entries()) {
			const item = node.items[matches.get(index) ?? -1];
			if (item !== undefined) {
				survivors.add(item);
				anchor = item;
				continue;
			}

			const block = blocks.get(anchor) ?? [];
			block.push(renderValue(value));
			blocks.set(anchor, block);
		}

		if (
			survivors.size === 0 &&
			!multiline(node) &&
			!holdsComments(node, node.items)
		) {
			replaceValue(node, next, ownIndent);
			return;
		}

		splice(node, node.items, survivors, blocks, indent);
	};

	editObject(document.root, document.value, target, "");

	const output = applyEdits(text, edits);
	const check = parseJsonDocument(output, document.dialect);
	if (check === undefined || !jsonEqual(check.value, target))
		throw new Error(
			"JSON Edit Failed: the edited document does not hold the merged value",
		);

	return output;
}

function applyEdits(text: string, edits: ReadonlyArray<Edit>): string {
	const ordered = edits
		.map((edit, order) => ({ edit, order }))
		.sort(
			(left, right) =>
				left.edit.start - right.edit.start ||
				left.edit.end - right.edit.end ||
				left.order - right.order,
		);

	let output = "";
	let cursor = 0;
	for (const { edit } of ordered) {
		if (edit.start < cursor)
			throw new Error(`JSON Edit Overlap: ${edit.start} < ${cursor}`);

		output += text.slice(cursor, edit.start) + edit.text;
		cursor = edit.end;
	}

	return output + text.slice(cursor);
}

function lineEnding(text: string): string {
	if (text.includes("\r\n")) return "\r\n";
	if (!text.includes("\n") && text.includes("\r")) return "\r";
	return "\n";
}

const fullDiffLimit = 250_000;
function commonSubsequence(
	current: ReadonlyArray<unknown>,
	next: ReadonlyArray<unknown>,
): ReadonlyMap<number, number> {
	const matches = new Map<number, number>();

	let head = 0;
	while (
		head < current.length &&
		head < next.length &&
		jsonEqual(current[head], next[head])
	)
		matches.set(head, head++);

	let tail = 0;
	while (
		tail < current.length - head &&
		tail < next.length - head &&
		jsonEqual(current[current.length - 1 - tail], next[next.length - 1 - tail])
	) {
		matches.set(next.length - 1 - tail, current.length - 1 - tail);
		tail++;
	}

	const rows = current.length - head - tail;
	const columns = next.length - head - tail;
	if (rows * columns > fullDiffLimit) {
		let cursor = head;
		for (let column = head; column < head + columns; column++) {
			let found = cursor;
			while (found < head + rows && !jsonEqual(current[found], next[column]))
				found++;

			if (found === head + rows) continue;

			matches.set(column, found);
			cursor = found + 1;
		}

		return matches;
	}

	const width = columns + 1;
	const lengths = new Array<number>((rows + 1) * width).fill(0);
	const at = (row: number, column: number) =>
		lengths[row * width + column] ?? 0;

	for (let row = rows - 1; row >= 0; row--)
		for (let column = columns - 1; column >= 0; column--)
			lengths[row * width + column] = jsonEqual(
				current[head + row],
				next[head + column],
			)
				? at(row + 1, column + 1) + 1
				: Math.max(at(row + 1, column), at(row, column + 1));

	let row = 0;
	let column = 0;
	while (row < rows && column < columns) {
		if (jsonEqual(current[head + row], next[head + column])) {
			matches.set(head + column++, head + row++);
			continue;
		}

		if (at(row + 1, column) >= at(row, column + 1)) row++;
		else column++;
	}

	return matches;
}
