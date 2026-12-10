import { formatJsonPath } from "./json";
import type { LineMergeConflict, LineMergeResult } from "./lines";
import type { MergeConflictResolution, MergeConflictResolver } from "./types";
import { ruleOnVersion, type VersionPaths } from "./version";

type Item<Value> =
	| { readonly kind: "text"; readonly line: string }
	| { readonly kind: "keyed"; readonly key: string; readonly value: Value };

interface Scalar {
	readonly kind: "scalar";
	readonly line: string;
	readonly value: string;
}

interface Block {
	readonly kind: "block";
	readonly head: string;
	readonly body: Body;
}

type Entry = Scalar | Block;

type Body =
	| {
			readonly kind: "empty" | "mapping" | "sequence";
			readonly items: Item<Entry>[];
	  }
	| { readonly kind: "opaque"; readonly lines: string[] };

export interface MergeYamlOptions {
	readonly resolution?: MergeConflictResolution;
	readonly resolveConflict?: MergeConflictResolver;
	readonly syntheticBase?: boolean;
	readonly versionPaths?: VersionPaths;
}

interface MergeContext {
	readonly resolution?: MergeConflictResolution;
	readonly resolveConflict?: MergeConflictResolver;
	readonly syntheticBase: boolean;
	readonly versionPaths?: VersionPaths;
	readonly conflicts: LineMergeConflict[];
	readonly indentations: ReadonlyMap<number, string>;
}

function isBlank(line: string): boolean {
	return line.trim() === "";
}

function isText(line: string): boolean {
	return isBlank(line) || line.trimStart().startsWith("#");
}

function unquote(value: string): string {
	if (
		(value.startsWith('"') && value.endsWith('"')) ||
		(value.startsWith("'") && value.endsWith("'"))
	)
		return value.slice(1, -1);

	return value;
}

function splitComment(value: string): { scalar: string; comment: string } {
	const trimmed = value.trimStart();
	const quote = trimmed[0];
	const closing =
		quote === '"' || quote === "'" ? trimmed.indexOf(quote, 1) + 1 : 0;

	const match = /(?:^|\s+)#.*$/.exec(trimmed.slice(closing));
	if (match === null) return { scalar: trimmed.trimEnd(), comment: "" };

	const start = closing + match.index;
	return {
		scalar: trimmed.slice(0, start).trimEnd(),
		comment: trimmed.slice(start),
	};
}

function normalizeValue(value: string): string {
	return unquote(splitComment(value).scalar);
}

function withUserComment(merged: Scalar, current: Scalar | undefined): Scalar {
	const userComment =
		current === undefined ? "" : splitComment(current.value).comment;

	if (userComment === "" || splitComment(merged.value).comment !== "")
		return merged;

	return {
		kind: "scalar",
		line: `${merged.line.trimEnd()}${userComment}`,
		value: `${merged.value.trimEnd()}${userComment}`,
	};
}

function mappingPair(line: string): { key: string; value: string } | undefined {
	const match =
		/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s:#][^:]*):(?:\s+(.*)|\s*)$/.exec(
			line,
		);

	if (match?.[1] === undefined) return undefined;

	return { key: unquote(match[1].trim()), value: match[2] ?? "" };
}

function leadingSpaces(line: string): string {
	return /^ */.exec(line)?.[0] ?? "";
}

function entryLine(entry: Entry): string {
	return entry.kind === "block" ? entry.head : entry.line;
}

function parseBody(head: string, lines: string[]): Body {
	const inlineValue = mappingPair(head.trimStart())?.value.trim() ?? "";
	if (inlineValue !== "" && !inlineValue.startsWith("#"))
		return { kind: "opaque", lines };

	const items: Item<Entry>[] = [];
	const keys = new Set<string>();

	let kind: "empty" | "mapping" | "sequence" = "empty";
	let indentation: string | undefined;
	let pending: string[] = [];
	let open:
		| { key: string; line: string; value: string; lines: string[] }
		| undefined;

	const flush = () => {
		if (open !== undefined) {
			const inside = pending.findLastIndex(
				(line) =>
					!isBlank(line) &&
					leadingSpaces(line).length > (indentation ?? "").length,
			);

			open.lines.push(...pending.slice(0, inside + 1));
			pending = pending.slice(inside + 1);
		}

		if (open !== undefined)
			items.push({
				kind: "keyed",
				key: open.key,
				value:
					open.lines.length === 0
						? { kind: "scalar", line: open.line, value: open.value }
						: {
								kind: "block",
								head: open.line,
								body: parseBody(open.line, open.lines),
							},
			});

		open = undefined;
		for (const line of pending) items.push({ kind: "text", line });

		pending = [];
	};

	for (const line of lines) {
		if (isText(line)) {
			pending.push(line);
			continue;
		}

		const leading = leadingSpaces(line);
		indentation ??= leading;
		if (leading.length > indentation.length) {
			if (open === undefined) return { kind: "opaque", lines };

			open.lines.push(...pending, line);
			pending = [];
			continue;
		}

		flush();

		const entry = line.slice(leading.length);
		if (leading !== indentation || /^(?:-\s+)?"[^"]*\\/.test(entry))
			return { kind: "opaque", lines };

		const sequence = /^-\s+(.+)$/.exec(entry);
		const mapping =
			sequence === null && leading !== "" ? mappingPair(entry) : undefined;

		const entryKind = sequence === null ? "mapping" : "sequence";
		const value = sequence?.[1] ?? mapping?.value;
		const key =
			sequence?.[1] === undefined ? mapping?.key : normalizeValue(sequence[1]);

		if (
			key === undefined ||
			value === undefined ||
			keys.has(key) ||
			(kind !== "empty" && kind !== entryKind)
		)
			return { kind: "opaque", lines };

		kind = entryKind;
		keys.add(key);

		const opensBlock =
			mapping !== undefined &&
			(value.trim() === "" || value.trimStart().startsWith("#"));

		if (opensBlock) open = { key, line, value, lines: [] };
		else
			items.push({
				kind: "keyed",
				key,
				value: { kind: "scalar", line, value },
			});
	}

	flush();

	return { kind, items };
}

function parseDocument(content: string): Item<Block>[] | undefined {
	const lines = content.replaceAll("\r\n", "\n").split("\n");
	if (lines.at(-1) === "") lines.pop();

	const items: Item<Block>[] = [];
	const keys = new Set<string>();
	let pending: Item<Block>[] = [];
	let active: { key: string; head: string; lines: string[] } | undefined;
	const finishBlock = () => {
		if (active !== undefined)
			items.push({
				kind: "keyed",
				key: active.key,
				value: {
					kind: "block",
					head: active.head,
					body: parseBody(active.head, active.lines),
				},
			});
	};

	for (const line of lines) {
		if (isText(line)) {
			pending.push({ kind: "text", line });
			continue;
		}

		if (/^\s/.test(line) || line.startsWith("- ")) {
			if (active === undefined) return undefined;

			for (const item of pending)
				if (item.kind === "text") active.lines.push(item.line);

			pending = [];
			active.lines.push(line);
			continue;
		}

		const pair = mappingPair(line);
		if (pair === undefined || keys.has(pair.key)) return undefined;

		const inside = pending.findLastIndex(
			(item) =>
				item.kind === "text" && !isBlank(item.line) && /^\s/.test(item.line),
		);

		if (active !== undefined)
			for (const item of pending.slice(0, inside + 1))
				if (item.kind === "text") active.lines.push(item.line);

		finishBlock();
		items.push(...(active === undefined ? pending : pending.slice(inside + 1)));
		pending = [];
		keys.add(pair.key);
		active = { key: pair.key, head: line, lines: [] };
	}

	const inside = pending.findLastIndex(
		(item) =>
			item.kind === "text" && !isBlank(item.line) && /^\s/.test(item.line),
	);

	if (active !== undefined)
		for (const item of pending.slice(0, inside + 1))
			if (item.kind === "text") active.lines.push(item.line);

	finishBlock();
	items.push(...(active === undefined ? pending : pending.slice(inside + 1)));

	return items;
}

function keyedValues<Value>(
	items: ReadonlyArray<Item<Value>>,
): Map<string, Value> {
	return new Map(
		items.flatMap((item) =>
			item.kind === "keyed" ? [[item.key, item.value]] : [],
		),
	);
}

function identity<Value>(item: Item<Value>): string | undefined {
	if (item.kind === "keyed") return `key:${item.key}`;
	return isBlank(item.line) ? undefined : `text:${item.line}`;
}

function isBlankItem<Value>(item: Item<Value> | undefined): boolean {
	return item?.kind === "text" && isBlank(item.line);
}

function mergeKeyedSequence<Value>(
	base: ReadonlyArray<Item<Value>>,
	current: ReadonlyArray<Item<Value>>,
	incoming: ReadonlyArray<Item<Value>>,
	mergeValue: (
		key: string,
		base: Value | undefined,
		current: Value | undefined,
		incoming: Value | undefined,
	) => Value | undefined,
	formatInsertedText: (line: string) => string = (line) => line,
): Item<Value>[] {
	const baseValues = keyedValues(base);
	const currentValues = keyedValues(current);
	const incomingValues = keyedValues(incoming);
	const mergedValues = new Map<string, Value>();
	for (const key of new Set([
		...baseValues.keys(),
		...currentValues.keys(),
		...incomingValues.keys(),
	])) {
		const value = mergeValue(
			key,
			baseValues.get(key),
			currentValues.get(key),
			incomingValues.get(key),
		);

		if (value !== undefined) mergedValues.set(key, value);
	}

	const baseText = new Set(
		base.flatMap((item) =>
			item.kind === "text" && !isBlank(item.line) ? [item.line] : [],
		),
	);

	const incomingText = new Set(
		incoming.flatMap((item) =>
			item.kind === "text" && !isBlank(item.line) ? [item.line] : [],
		),
	);

	const forgeRemoved = (item: Item<Value>, index: number) => {
		if (item.kind === "keyed") return !mergedValues.has(item.key);
		if (!baseText.has(item.line) || incomingText.has(item.line)) return false;

		for (const following of current.slice(index + 1)) {
			if (following.kind === "text") break;
			if (mergedValues.has(following.key)) return false;
		}

		return true;
	};

	const output: Item<Value>[] = [];

	let removedSinceKept = false;
	for (const [index, item] of current.entries()) {
		if (forgeRemoved(item, index)) {
			removedSinceKept = true;
			continue;
		}

		if (
			removedSinceKept &&
			isBlankItem(item) &&
			(output.length === 0 || isBlankItem(output.at(-1)))
		)
			continue;

		removedSinceKept = false;
		output.push(
			item.kind === "keyed"
				? { ...item, value: mergedValues.get(item.key) ?? item.value }
				: item,
		);
	}

	if (removedSinceKept) while (isBlankItem(output.at(-1))) output.pop();

	const inOutput = (item: Item<Value>) =>
		output.some((candidate) => identity(candidate) === identity(item));

	const willInsert = (item: Item<Value>) =>
		item.kind === "keyed" && !inOutput(item) && mergedValues.has(item.key);

	const headsInsertedEntry = (index: number) => {
		for (const following of incoming.slice(index + 1)) {
			if (following.kind === "keyed") return willInsert(following);
			if (isBlank(following.line)) return false;
		}

		return false;
	};

	let anchor: Item<Value> | undefined;
	let blanks: Item<Value>[] = [];
	for (const [index, item] of incoming.entries()) {
		const itemIdentity = identity(item);
		if (itemIdentity === undefined) {
			blanks.push(item);
			continue;
		}

		const existing = output.find(
			(candidate) => identity(candidate) === itemIdentity,
		);

		const shouldInsert =
			existing === undefined &&
			(item.kind === "keyed"
				? mergedValues.has(item.key)
				: !baseText.has(item.line) && headsInsertedEntry(index));

		if (shouldInsert) {
			let insertAt = anchor === undefined ? 0 : output.indexOf(anchor) + 1;
			if (blanks.length > 0)
				while (true) {
					const next = output[insertAt];
					if (next?.kind !== "keyed" || incomingValues.has(next.key)) break;
					insertAt++;
				}

			const inserted =
				item.kind === "keyed"
					? { ...item, value: mergedValues.get(item.key) ?? item.value }
					: { ...item, line: formatInsertedText(item.line) };

			output.splice(insertAt, 0, ...blanks, inserted);
			anchor = inserted;
		}

		if (existing !== undefined) anchor = existing;

		blanks = [];
	}

	return output;
}

function mergeScalar<Value>(
	label: string,
	base: Value | undefined,
	current: Value | undefined,
	incoming: Value | undefined,
	compare: (value: Value) => string,
	display: (value: Value) => string,
	context: MergeContext,
): Value | undefined {
	const equal = (left: Value | undefined, right: Value | undefined) =>
		left === undefined || right === undefined
			? left === right
			: compare(left) === compare(right);

	if (equal(current, incoming)) return current;
	if (context.syntheticBase && current === undefined) return incoming;
	if (!context.syntheticBase) {
		if (equal(base, incoming)) return current;
		if (equal(base, current)) return incoming;
	}

	context.conflicts.push({
		label,
		...(base === undefined ? {} : { base: display(base) }),
		...(current === undefined ? {} : { user: display(current) }),
		...(incoming === undefined ? {} : { forge: display(incoming) }),
	});

	return (context.resolveConflict?.(label) ?? context.resolution) === "user"
		? current
		: incoming;
}

function blockLines(block: Block): string[] {
	return [
		block.head,
		...(block.body.kind === "opaque"
			? block.body.lines
			: block.body.items.flatMap((item) =>
					item.kind === "text"
						? [item.line]
						: item.value.kind === "block"
							? blockLines(item.value)
							: [item.value.line],
				)),
	];
}

function shiftLine(line: string, from: string, to: string): string {
	return !line.startsWith(from) || (isBlank(line) && line.length <= from.length)
		? line
		: `${to}${line.slice(from.length)}`;
}

function shiftBlock(block: Block, from: string, to: string): Block {
	const shift = (line: string) => shiftLine(line, from, to);
	const { body } = block;
	return {
		kind: "block",
		head: shift(block.head),
		body:
			body.kind === "opaque"
				? { kind: "opaque", lines: body.lines.map(shift) }
				: {
						kind: body.kind,
						items: body.items.map((item) =>
							item.kind === "text"
								? { kind: "text", line: shift(item.line) }
								: { ...item, value: shiftEntry(item.value, from, to) },
						),
					},
	};
}

function shiftEntry(entry: Entry, from: string, to: string): Entry {
	return entry.kind === "block"
		? shiftBlock(entry, from, to)
		: { ...entry, line: shiftLine(entry.line, from, to) };
}

function indentEntry(entry: Entry, indentation: string): Entry {
	return shiftEntry(entry, leadingSpaces(entryLine(entry)), indentation);
}

function entryText(entry: Entry): string[] {
	const indentation = leadingSpaces(entryLine(entry));
	const lines = entry.kind === "block" ? blockLines(entry) : [entry.line];
	return lines.map((line) => shiftLine(line, indentation, ""));
}

function compareEntry(entry: Entry): string {
	if (entry.kind === "scalar")
		return ["scalar", normalizeValue(entry.value)].join("\n");

	return [
		entry.body.kind,
		normalizeValue(mappingPair(entry.head.trimStart())?.value ?? ""),
		...entryText(entry).slice(1),
	].join("\n");
}

function displayEntry(entry: Entry): string {
	return entryText(entry).join("\n");
}

function blockOf(entry: Entry | undefined): Block | undefined {
	return entry?.kind === "block" ? entry : undefined;
}

function scalarOf(entry: Entry | undefined): Scalar | undefined {
	return entry?.kind === "scalar" ? entry : undefined;
}

function mergeEntry(
	path: ReadonlyArray<string>,
	label: string,
	base: Entry | undefined,
	current: Entry | undefined,
	incoming: Entry | undefined,
	indentation: string,
	context: MergeContext,
): Entry | undefined {
	const sides = [base, current, incoming];
	if (sides.every((entry) => entry === undefined || entry.kind === "block"))
		return mergeBlock(
			path,
			blockOf(base),
			blockOf(current),
			blockOf(incoming),
			indentation,
			context,
		);

	if (sides.some((entry) => entry?.kind === "block")) {
		const merged = mergeScalar(
			formatJsonPath(path),
			base,
			current,
			incoming,
			compareEntry,
			displayEntry,
			context,
		);

		return merged === undefined || merged === current
			? merged
			: indentEntry(merged, indentation);
	}

	const baseScalar = scalarOf(base);
	const currentScalar = scalarOf(current);
	const incomingScalar = scalarOf(incoming);
	if (
		currentScalar !== undefined &&
		incomingScalar !== undefined &&
		context.versionPaths?.(path) === true
	) {
		const ruling = ruleOnVersion(
			baseScalar === undefined ? undefined : normalizeValue(baseScalar.value),
			normalizeValue(currentScalar.value),
			normalizeValue(incomingScalar.value),
		);

		if (ruling === "keep-project") return currentScalar;
		if (ruling === "take-floor")
			return indentEntry(
				withUserComment(incomingScalar, currentScalar),
				indentation,
			);
	}

	const merged = mergeScalar(
		label,
		baseScalar,
		currentScalar,
		incomingScalar,
		(entry) => normalizeValue(entry.value),
		(entry) => entry.value,
		context,
	);

	if (merged === undefined || merged === currentScalar) return merged;

	return indentEntry(withUserComment(merged, currentScalar), indentation);
}

function entryIndentation(
	path: ReadonlyArray<string>,
	current: Block | undefined,
	headIndentation: string,
	context: MergeContext,
): string {
	const own =
		current === undefined || current.body.kind === "opaque"
			? undefined
			: current.body.items.find((item) => item.kind === "keyed");

	if (own?.kind === "keyed") return leadingSpaces(entryLine(own.value));

	const inherited = context.indentations.get(path.length - 1);
	return inherited !== undefined && inherited.length > headIndentation.length
		? inherited
		: `${headIndentation}  `;
}

function mergeBlock(
	path: ReadonlyArray<string>,
	base: Block | undefined,
	current: Block | undefined,
	incoming: Block | undefined,
	headIndentation: string,
	context: MergeContext,
): Block | undefined {
	const blocks = [base, current, incoming].filter(
		(block) => block !== undefined,
	);

	const kinds = new Set(
		blocks.map((block) => block.body.kind).filter((kind) => kind !== "empty"),
	);

	const label = path.length === 1 ? path.join("") : formatJsonPath(path);
	if (kinds.has("opaque") || kinds.size > 1) {
		const merged = mergeScalar(
			label,
			base,
			current,
			incoming,
			compareEntry,
			displayEntry,
			context,
		);

		return merged === undefined || merged === current
			? merged
			: shiftBlock(merged, leadingSpaces(merged.head), headIndentation);
	}

	const template = current ?? incoming;
	if (template === undefined) return undefined;

	const kind =
		template.body.kind === "empty"
			? (incoming?.body.kind ?? base?.body.kind ?? "empty")
			: template.body.kind;

	if (kind === "opaque") return undefined;

	const entries = (block: Block | undefined) =>
		block === undefined || block.body.kind === "opaque" ? [] : block.body.items;

	const indentation = entryIndentation(path, current, headIndentation, context);
	const items = mergeKeyedSequence(
		entries(base),
		entries(current),
		entries(incoming),
		(entryKey, baseEntry, currentEntry, incomingEntry) =>
			mergeEntry(
				[...path, entryKey],
				kind === "sequence"
					? `${formatJsonPath(path)}[${JSON.stringify(entryKey)}]`
					: formatJsonPath([...path, entryKey]),
				baseEntry,
				currentEntry,
				incomingEntry,
				indentation,
				context,
			),
		(line) => `${indentation}${line.trimStart()}`,
	);

	const hasKeyed = (candidates: ReadonlyArray<Item<Entry>>) =>
		candidates.some((item) => item.kind === "keyed");

	const hasText = items.some(
		(item) => item.kind === "text" && !isBlank(item.line),
	);

	const headComment = (block: Block | undefined) =>
		block === undefined
			? ""
			: splitComment(mappingPair(block.head.trimStart())?.value ?? "").comment;

	const userHeadComment =
		headComment(current) !== "" && headComment(current) !== headComment(base);

	if (path.length > 1 && !hasKeyed(items) && !hasText && !userHeadComment)
		return undefined;

	if (path.length > 1 && !hasKeyed(items) && current !== undefined)
		return {
			kind: "block",
			head: `${headIndentation}${current.head.trimStart()}`,
			body: { kind, items },
		};

	if (items.length === 0 && (current === undefined || incoming === undefined)) {
		if (blocks.some((block) => hasKeyed(entries(block)))) return undefined;

		return mergeScalar(
			label,
			base,
			current,
			incoming,
			() => "",
			(block) => block.head,
			context,
		);
	}

	return {
		kind: "block",
		head: `${headIndentation}${template.head.trimStart()}`,
		body: { kind, items },
	};
}

function depthIndentations(
	items: ReadonlyArray<Item<Block>>,
): Map<number, string> {
	const found = new Map<number, string>();
	const visit = (block: Block, depth: number) => {
		if (block.body.kind === "opaque") return;

		const headIndentation = leadingSpaces(block.head);
		for (const item of block.body.items) {
			if (item.kind === "text") continue;

			const leading = leadingSpaces(entryLine(item.value));
			if (!found.has(depth) && leading.length > headIndentation.length)
				found.set(depth, leading);

			if (item.value.kind === "block") visit(item.value, depth + 1);
		}
	};

	for (const item of items) if (item.kind === "keyed") visit(item.value, 0);

	return found;
}

export function threeWayMergeYaml(
	base: string,
	current: string,
	incoming: string,
	options: MergeYamlOptions = {},
): LineMergeResult | undefined {
	const baseItems = parseDocument(base);
	const currentItems = parseDocument(current);
	const incomingItems = parseDocument(incoming);
	if (
		baseItems === undefined ||
		currentItems === undefined ||
		incomingItems === undefined
	)
		return undefined;

	const context: MergeContext = {
		resolution: options.resolution,
		resolveConflict: options.resolveConflict,
		syntheticBase: options.syntheticBase ?? false,
		versionPaths: options.versionPaths,
		conflicts: [],
		indentations: depthIndentations(currentItems),
	};

	const items = mergeKeyedSequence(
		baseItems,
		currentItems,
		incomingItems,
		(key, baseBlock, currentBlock, incomingBlock) =>
			mergeBlock([key], baseBlock, currentBlock, incomingBlock, "", context),
	);

	const lines = items.flatMap((item) =>
		item.kind === "text" ? [item.line] : blockLines(item.value),
	);

	return {
		merged: lines.length === 0 ? "" : `${lines.join("\n")}\n`,
		conflicts: context.conflicts.map((conflict) => conflict.label),
		...(context.conflicts.length === 0
			? {}
			: { conflictValues: context.conflicts }),
	};
}
