import { Effect } from "effect";
import { PlannerError } from "./errors";
import {
	type CatalogMode,
	catalogNameFor,
	type Dependency,
} from "./operations";

export interface WorkspaceCatalogEntry {
	readonly catalog: string;
	readonly name: string;
	readonly version: string;
}

export interface WorkspaceDependencies {
	readonly catalog: ReadonlyArray<WorkspaceCatalogEntry>;
	readonly referenced: ReadonlySet<string>;
}

export interface ContributedDependency {
	readonly definitionId: string;
	readonly dependency: Dependency;
}

export interface WorkspaceDependencyInputs {
	readonly contributed: ReadonlyArray<ContributedDependency>;
	readonly mode: CatalogMode;
	readonly previousCatalog: ReadonlyArray<WorkspaceCatalogEntry>;
	readonly userReferenced: ReadonlySet<string>;
	readonly keepPrevious: boolean;
}

function catalogKey(catalog: string, name: string): string {
	return JSON.stringify([catalog, name]);
}

function describe(
	contributed: ContributedDependency,
	sameCatalog: boolean,
): string {
	const { catalog, version } = contributed.dependency;
	if (sameCatalog) return version;

	return catalog === undefined
		? `${version} inline`
		: `${version} in catalog ${catalog === "" ? "default" : catalog}`;
}

function versionConflict(
	contributed: ReadonlyArray<ContributedDependency>,
): PlannerError | undefined {
	const seen = new Map<string, ContributedDependency>();
	for (const next of contributed) {
		const first = seen.get(next.dependency.name);
		if (first === undefined) {
			seen.set(next.dependency.name, next);
			continue;
		}

		const sameCatalog = first.dependency.catalog === next.dependency.catalog;
		if (first.dependency.version !== next.dependency.version || !sameCatalog)
			return new PlannerError({
				path: next.dependency.name,
				reason: "dependency-version-conflict",
				detail: `Dependency Version Conflict: ${next.dependency.name} is ${describe(first, sameCatalog)} from ${first.definitionId} and ${describe(next, sameCatalog)} from ${next.definitionId}`,
			});
	}

	return undefined;
}

function contributedCatalog(
	contributed: ReadonlyArray<ContributedDependency>,
	mode: CatalogMode,
): ReadonlyArray<WorkspaceCatalogEntry> {
	const entries = new Map<string, WorkspaceCatalogEntry>();
	for (const { dependency } of contributed) {
		const catalog = catalogNameFor(dependency, mode);
		if (catalog === undefined) continue;

		entries.set(catalogKey(catalog, dependency.name), {
			catalog,
			name: dependency.name,
			version: dependency.version,
		});
	}

	return [...entries.values()];
}

export function resolveWorkspaceDependencies(
	inputs: WorkspaceDependencyInputs,
): Effect.Effect<WorkspaceDependencies, PlannerError> {
	const conflict = versionConflict(inputs.contributed);
	if (conflict !== undefined) return Effect.fail(conflict);

	const contributed = contributedCatalog(inputs.contributed, inputs.mode);
	const held = new Set(
		contributed.map((entry) => catalogKey(entry.catalog, entry.name)),
	);

	const retained = inputs.previousCatalog.filter(
		(entry) =>
			(inputs.keepPrevious || inputs.userReferenced.has(entry.name)) &&
			!held.has(catalogKey(entry.catalog, entry.name)),
	);

	const catalog = [...contributed, ...retained].sort(
		(left, right) =>
			left.catalog.localeCompare(right.catalog) ||
			left.name.localeCompare(right.name),
	);

	return Effect.succeed({
		catalog,
		referenced: new Set([
			...inputs.contributed.map(({ dependency }) => dependency.name),
			...inputs.userReferenced,
		]),
	});
}
