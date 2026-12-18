import { formatJsonPath, isPlainObject, jsonEqual } from "./merge/json";
import { parseJsonDocument } from "./merge/json-document";

export function packageCells(value: Record<string, unknown>) {
	const cells = new Map<string, unknown>();
	function visit(path: string[], item: unknown) {
		if (isPlainObject(item) && Object.keys(item).length) {
			for (const [key, child] of Object.entries(item))
				visit([...path, key], child);

			return;
		}

		cells.set(formatJsonPath(path), item);
	}

	for (const [key, item] of Object.entries(value))
		if (key === "exports" || key === "imports")
			cells.set(key, JSON.stringify(item));
		else visit([key], item);

	return cells;
}

export function withinPackageKeys(
	current: string,
	incoming: string,
	keys: ReadonlySet<string>,
) {
	const before = parseJsonDocument(current, "json");
	const after = parseJsonDocument(incoming, "json");
	if (!before || !after) return false;

	const previous = packageCells(before.value);
	const next = packageCells(after.value);
	for (const key of new Set([...previous.keys(), ...next.keys()]))
		if (!keys.has(key) && !jsonEqual(previous.get(key), next.get(key)))
			return false;

	return true;
}
