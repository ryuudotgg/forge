type Identifier = bigint | string;

interface Version {
	readonly operator: string;
	readonly release: ReadonlyArray<bigint>;
	readonly prerelease: ReadonlyArray<Identifier>;
}

export type FloorRuling = "keep-project" | "take-floor" | "per-key";

export type VersionPaths = (path: ReadonlyArray<string>) => boolean;

const numeric = "(0|[1-9]\\d*)";

const lowerBound = new RegExp(
	`^([\\^~]?)${numeric}\\.${numeric}\\.${numeric}(?:-([0-9A-Za-z.]+))?$`,
);

function identifier(part: string): Identifier | undefined {
	if (/^(0|[1-9]\d*)$/.test(part)) return BigInt(part);
	if (/^[A-Za-z]+$/.test(part)) return part;
	return undefined;
}

function parseVersion(value: string): Version | undefined {
	const match = lowerBound.exec(value.trim());
	if (match === null) return undefined;

	const [, operator = "", major, minor, patch, tag] = match;
	const prerelease = (tag === undefined ? [] : tag.split(".")).map(identifier);
	if (prerelease.some((part) => part === undefined)) return undefined;

	return {
		operator,
		release: [BigInt(major ?? 0), BigInt(minor ?? 0), BigInt(patch ?? 0)],
		prerelease: prerelease.filter((part) => part !== undefined),
	};
}

function compareIdentifiers(left: Identifier, right: Identifier): number {
	if (typeof left !== typeof right) return typeof left === "bigint" ? -1 : 1;
	return left < right ? -1 : left > right ? 1 : 0;
}

function compareVersions(left: Version, right: Version): number {
	for (const [index, part] of left.release.entries()) {
		const difference = compareIdentifiers(part, right.release[index] ?? 0n);
		if (difference !== 0) return difference;
	}

	if (left.prerelease.length === 0 || right.prerelease.length === 0)
		return right.prerelease.length - left.prerelease.length;

	for (const [index, part] of left.prerelease.entries()) {
		const other = right.prerelease[index];
		if (other === undefined) return 1;

		const difference = compareIdentifiers(part, other);
		if (difference !== 0) return difference;
	}

	return left.prerelease.length - right.prerelease.length;
}

export function ruleOnVersion(
	base: string | undefined,
	project: string,
	floor: string,
): FloorRuling {
	const held = parseVersion(project);
	const lowest = parseVersion(floor);
	if (base === project || held === undefined || lowest === undefined)
		return "per-key";

	if (compareVersions(held, lowest) >= 0) return "keep-project";

	const written = base === undefined ? undefined : parseVersion(base);
	return written !== undefined &&
		written.operator === held.operator &&
		compareVersions(held, written) >= 0
		? "take-floor"
		: "per-key";
}

export function pnpmCatalogPath(path: ReadonlyArray<string>): boolean {
	return (
		(path.length === 2 && path[0] === "catalog") ||
		(path.length === 3 && path[0] === "catalogs")
	);
}

export function dependencyVersionPath(path: ReadonlyArray<string>): boolean {
	return (
		path.length === 2 &&
		[
			"dependencies",
			"devDependencies",
			"peerDependencies",
			"optionalDependencies",
		].includes(path[0] ?? "")
	);
}
