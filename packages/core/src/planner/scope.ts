import { Effect, Option, Schema } from "effect";
import { lastRender } from "../apply/decision";
import {
	ensureContained,
	hashContent,
	pathExists,
	readFile,
} from "../apply/disk";
import type { WorkspaceCatalogEntry, WorkspaceDependencies } from "../catalog";
import { ForgeError } from "../errors";
import { formatJson } from "../format/json";
import { formatJsonPath, isPlainObject, jsonEqual } from "../merge/json";
import { parseJsonDocument } from "../merge/json-document";
import { packageCells } from "../package-cells";
import type { PlannedFile, ProjectPlan } from "../planner";
import { sortPackageJson } from "../sort/package-json";
import { State } from "../state";
import type { LockfileArtifact } from "../state-format";
import { dependencyDeclarations } from "../workspace-references";
import { listAnd } from "./messages";
import type { Selected } from "./select";

const storedBase = Effect.fn("Planner.storedBase")(function* (
	root: string,
	hash: string,
) {
	yield* ensureContained(root, `.forge/bases/${hash}`);
	return yield* State.readBase(root, hash).pipe(
		Effect.catchTag("BaseUnreadable", () =>
			Effect.fail(fullUpdate("Forge couldn't verify a stored base.")),
		),
	);
});

function fullUpdate(reason: string) {
	return new ForgeError({
		message: `${reason} Run forge update without --only first.`,
	});
}

function requiresIds<C>(
	project: Selected<C>,
	reason: string,
	ids: readonly string[],
) {
	const installed = new Set(project.directAddons.map((addon) => addon.id));
	const names = listAnd.format(ids);
	if (!ids.length) return fullUpdate(reason);
	if (ids.some((id) => !installed.has(id)))
		return fullUpdate(`${reason} Check the contributors ${names}.`);

	return new ForgeError({
		message: `${reason} Include ${names} by repeating --only for each addon.`,
	});
}

interface Consumer {
	readonly name: string;
	readonly owners: readonly string[];
	readonly catalog: string | undefined;
	readonly uncertain?: boolean;
}

export const previousConsumers = Effect.fn("Planner.previousConsumers")(
	function* <C>(project: Selected<C>) {
		const consumers: Consumer[] = [];
		for (const artifact of Object.values(project.existingLockfile.artifacts)) {
			if (
				!artifact.base ||
				(artifact.path !== "package.json" &&
					!artifact.path.endsWith("/package.json"))
			)
				continue;

			const base = yield* storedBase(project.projectRoot, artifact.base.hash);
			for (const { name, section, specifier } of dependencyDeclarations(base)) {
				const key = formatJsonPath([section, name]);
				const recorded =
					artifact.definitionIds.length === 1
						? artifact.definitionIds
						: artifact.base.cells?.[key];

				consumers.push({
					name,
					owners: recorded ?? artifact.definitionIds,
					uncertain: !recorded && artifact.definitionIds.length > 1,
					catalog: specifier.startsWith("catalog:")
						? specifier.slice(8)
						: undefined,
				});
			}
		}

		return consumers;
	},
);

interface WorkspaceScope<C> {
	readonly project: Selected<C>;
	readonly only: ReadonlySet<string>;
	readonly workspaceId: string;
	readonly previous: readonly WorkspaceCatalogEntry[];
	readonly ownsCatalog: boolean;
	readonly userReferences: ReadonlySet<string>;
	readonly next: WorkspaceDependencies;
	readonly before: readonly Consumer[];
	readonly after: readonly Consumer[];
	readonly render: (workspace: WorkspaceDependencies) => unknown;
}

function withDependency(
	base: WorkspaceDependencies,
	source: WorkspaceDependencies,
	name: string,
): WorkspaceDependencies {
	const referenced = new Set(base.referenced);
	if (source.referenced.has(name)) referenced.add(name);
	else referenced.delete(name);

	const catalog = [
		...base.catalog.filter((entry) => entry.name !== name),
		...source.catalog.filter((entry) => entry.name === name),
	].sort(
		(a, b) =>
			a.catalog.localeCompare(b.catalog) || a.name.localeCompare(b.name),
	);

	return { catalog, referenced };
}

export function checkWorkspaceScope<C>({
	project,
	only,
	workspaceId,
	previous,
	ownsCatalog,
	userReferences,
	next,
	before,
	after,
	render,
}: WorkspaceScope<C>) {
	const required = new Set<string>();
	const past = Map.groupBy(before, (entry) => entry.name);
	const future = Map.groupBy(after, (entry) => entry.name);
	const baseline = {
		catalog: ownsCatalog
			? previous
			: previous.filter((entry) =>
					past.get(entry.name)?.some((user) => user.catalog === entry.catalog),
				),
		referenced: new Set([...past.keys(), ...userReferences]),
	};

	const previousByName = Map.groupBy(baseline.catalog, (entry) => entry.name);
	const nextByName = Map.groupBy(next.catalog, (entry) => entry.name);
	const names = new Set([
		...past.keys(),
		...future.keys(),
		...previousByName.keys(),
		...nextByName.keys(),
	]);

	const original = render(baseline);
	const rendered = render(next);
	for (const name of names) {
		const prior = past.get(name) ?? [];
		const incoming = future.get(name) ?? [];
		const oldEntries = previousByName.get(name) ?? [];
		const newEntries = nextByName.get(name) ?? [];
		const changedReference =
			baseline.referenced.has(name) !== next.referenced.has(name);

		const changedCatalog = !jsonEqual(oldEntries, newEntries);
		if (!changedReference && !changedCatalog) continue;

		const affectsOutput =
			!jsonEqual(original, render(withDependency(baseline, next, name))) ||
			!jsonEqual(rendered, render(withDependency(next, baseline, name)));

		if (!ownsCatalog && !affectsOutput) continue;

		const catalogs = new Set(
			[...oldEntries, ...newEntries].map((entry) => entry.catalog),
		);

		const owners = new Set<string>();
		for (const catalog of catalogs) {
			const matches = (entry: WorkspaceCatalogEntry) =>
				entry.catalog === catalog;

			if (jsonEqual(oldEntries.find(matches), newEntries.find(matches)))
				continue;

			const users = [...prior, ...incoming].filter(
				(entry) => entry.catalog === catalog,
			);

			if (!users.length && only.has(workspaceId))
				return fullUpdate(
					`Forge can't verify who owns the catalog entry for ${name}.`,
				);

			for (const user of users) for (const id of user.owners) owners.add(id);
		}

		if (changedReference && affectsOutput)
			for (const user of [...prior, ...incoming])
				for (const id of user.owners) owners.add(id);

		if (
			!owners.size ||
			(!only.has(workspaceId) && ![...owners].some((id) => only.has(id)))
		)
			continue;

		if (
			prior.some(
				(entry) => entry.uncertain && entry.owners.some((id) => owners.has(id)),
			)
		)
			return fullUpdate(
				`Forge can't verify the previous contributors to ${name}.`,
			);

		for (const id of [workspaceId, ...owners])
			if (!only.has(id)) required.add(id);
	}

	if (required.size)
		return requiresIds(
			project,
			"The selected updates share workspace dependency changes.",
			[...required],
		);
}

function projectValues(
	previous: Record<string, unknown>,
	next: Record<string, unknown>,
	keys: ReadonlySet<string>,
	path: string[] = [],
): Record<string, unknown> {
	const result = new Map<string, unknown>();
	for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
		const child = [...path, key];
		const before = Object.hasOwn(previous, key) ? previous[key] : undefined;
		const after = Object.hasOwn(next, key) ? next[key] : undefined;
		if (keys.has(formatJsonPath(child))) {
			if (after !== undefined) result.set(key, after);
			continue;
		}

		if (
			(isPlainObject(before) || before === undefined) &&
			(isPlainObject(after) || after === undefined) &&
			(isPlainObject(before) || isPlainObject(after))
		) {
			const nested = projectValues(before ?? {}, after ?? {}, keys, child);
			if (
				Object.keys(nested).length ||
				(isPlainObject(before) && !Object.keys(before).length)
			)
				result.set(key, nested);
		} else if (before !== undefined) result.set(key, before);
	}

	return Object.fromEntries(result);
}

const sharedPackage = Effect.fn("Planner.sharedPackage")(function* <C>(
	project: Selected<C>,
	only: ReadonlySet<string>,
	file: PlannedFile,
	previous: LockfileArtifact,
	next: LockfileArtifact,
	stored: string,
) {
	const oldOwners = previous.base?.cells;
	const newOwners = next.base?.cells;
	const before = parseJsonDocument(stored, "json")?.value;
	const after = parseJsonDocument(file.content, "json")?.value;
	const unknown = fullUpdate(
		`Forge can't verify which addons own the keys in ${file.path}.`,
	);

	if (
		!oldOwners ||
		!newOwners ||
		!before ||
		!after ||
		previous.base?.origin ||
		next.base?.mergeKind !== "json" ||
		previous.base?.mergeKind !== "json"
	)
		return yield* unknown;

	const oldValues = packageCells(before);
	const newValues = packageCells(after);
	const keys = new Set<string>();
	const cells = new Map(Object.entries(oldOwners));
	const required = prerequisites(project, only);

	for (const key of new Set([...oldValues.keys(), ...newValues.keys()])) {
		const prior = Object.hasOwn(oldOwners, key) ? (oldOwners[key] ?? []) : [];
		const incoming = Object.hasOwn(newOwners, key)
			? (newOwners[key] ?? [])
			: [];

		if (
			(oldValues.has(key) && !prior.length) ||
			(newValues.has(key) && !incoming.length) ||
			prior.some((id) => !previous.definitionIds.includes(id))
		)
			return yield* unknown;

		if (
			jsonEqual(oldValues.get(key), newValues.get(key)) &&
			jsonEqual(prior, incoming)
		)
			continue;

		const owners = [...new Set([...prior, ...incoming])];
		if (!owners.some((id) => only.has(id))) {
			const missing = owners.filter((id) => required.has(id));
			if (missing.length)
				return yield* requiresIds(
					project,
					`The selected addons need a change to ${file.path}.`,
					missing,
				);

			continue;
		}

		const others = owners.filter((id) => !only.has(id));
		if (others.length)
			return yield* requiresIds(
				project,
				`${file.path} shares ${key} with other contributors.`,
				others,
			);

		keys.add(key);

		if (incoming.length) cells.set(key, incoming);
		else cells.delete(key);
	}

	if (!keys.size) return;

	const value = projectValues(before, after, keys);
	const projected = packageCells(value);
	for (const key of new Set([
		...oldValues.keys(),
		...newValues.keys(),
		...projected.keys(),
	]))
		if (
			!jsonEqual(
				projected.get(key),
				(keys.has(key) ? newValues : oldValues).get(key),
			)
		)
			return yield* unknown;

	const content = formatJson(sortPackageJson(value), { compact: false });
	const hash = yield* hashContent(content);
	return {
		write: { ...file, content, packageKeys: keys },
		artifact: {
			...next,
			hash,
			base: { ...next.base, hash, cells: Object.fromEntries(cells) },
		},
	};
});

export function prerequisites<C>(
	project: Selected<C>,
	only: ReadonlySet<string>,
) {
	const required = new Set(only);
	for (const id of required) {
		const definition = project.definitions.find((entry) => entry.id === id);
		for (const dependency of definition?.dependencies ?? [])
			if (project.definitions.some((entry) => entry.id === dependency.id))
				required.add(dependency.id);
	}

	return required;
}

export const validateSelection = Effect.fn("Planner.validateSelection")(
	function* <C>(project: Selected<C>, only: ReadonlySet<string>) {
		const { existingManifest: manifest, projectRoot } = project;

		if (!only.size)
			return yield* new ForgeError({
				message: "Choose an installed addon for --only.",
			});

		for (const id of only) {
			if (manifest.imports?.some((entry) => entry.name === id))
				return yield* new ForgeError({
					message: `${id} is imported. Use forge add --from with --replace to update it.`,
				});

			if (!project.registry.addons.some((addon) => addon.id === id))
				return yield* new ForgeError({
					message: `Forge doesn't recognize the addon ${id}.`,
				});

			if (
				!manifest.installs.some(
					(install) => install.definitionId === id && install.targets.length,
				)
			)
				return yield* new ForgeError({
					message: `${id} isn't installed in this project.`,
				});
		}

		for (const name of ["manifest", "lock"]) {
			const path = `.forge/${name}.json`;
			const full = yield* ensureContained(projectRoot, path);
			const header = Schema.decodeUnknownOption(
				Schema.fromJsonString(Schema.Struct({ schemaVersion: Schema.Number })),
			)(yield* readFile(full, path));

			if (Option.isNone(header) || header.value.schemaVersion === 1)
				return yield* fullUpdate(`Forge needs to migrate ${path}.`);
		}
	},
);

const validateScope = Effect.fn("Planner.validateScope")(function* <C>(
	{ existingManifest: manifest }: Selected<C>,
	plan: ProjectPlan,
) {
	if (
		!jsonEqual(manifest.config, plan.manifest.config) ||
		!jsonEqual(manifest.modules, plan.manifest.modules) ||
		plan.directoryMoves?.length ||
		plan.removedRoots?.length
	)
		return yield* fullUpdate(
			"Forge needs to migrate this project's settings or modules.",
		);

	const changedInstalls = [
		...manifest.installs,
		...plan.manifest.installs,
	].filter(
		(install) =>
			!manifest.installs.some((old) => jsonEqual(old, install)) ||
			!plan.manifest.installs.some((current) => jsonEqual(current, install)),
	);

	if (changedInstalls.length)
		return yield* fullUpdate(
			`Forge needs to change the installed targets for ${listAnd.format(new Set(changedInstalls.map((entry) => entry.definitionId)))}.`,
		);
});

const scopedSurface = Effect.fn("Planner.scopedSurface")(function* <C>(
	project: Selected<C>,
	only: ReadonlySet<string>,
	file: PlannedFile,
	old: LockfileArtifact | undefined,
	current: LockfileArtifact,
	others: readonly string[],
	changed: boolean,
) {
	const { projectRoot } = project;
	if (
		!(yield* pathExists(
			yield* ensureContained(projectRoot, file.path),
			file.path,
		))
	)
		return yield* requiresIds(
			project,
			`Restoring ${file.path} affects other contributors.`,
			others,
		);

	if (
		!changed &&
		(!old?.base?.cells || jsonEqual(old.base.cells, current.base?.cells))
	)
		return;

	if (
		!old ||
		!jsonEqual(old.definitionIds, current.definitionIds) ||
		!current.base?.cells ||
		!old.base
	)
		return yield* requiresIds(
			project,
			`Forge can't split changes to ${file.path}.`,
			others,
		);

	const stored = yield* storedBase(projectRoot, old.base.hash);
	return yield* sharedPackage(project, only, file, old, current, stored);
});

function omittedInputs(
	inputs: ReadonlySet<string>,
	only: ReadonlySet<string>,
	full: Readonly<Record<string, LockfileArtifact>>,
	scoped: Readonly<Record<string, LockfileArtifact>>,
) {
	const missing = new Set<string>();
	if (!inputs.size) return missing;

	for (const id of new Set([...Object.keys(full), ...Object.keys(scoped)])) {
		const incoming = full[id];
		const retained = scoped[id];
		if (lastRender(incoming) === lastRender(retained)) continue;

		for (const file of [incoming, retained]) {
			if (!file || !inputs.has(file.path)) continue;

			for (const owner of file.definitionIds)
				if (!only.has(owner)) missing.add(owner);
		}
	}

	return missing;
}

export const scopeUpdate = Effect.fn("Planner.scopeUpdate")(function* <C>(
	project: Selected<C>,
	plan: ProjectPlan,
	only: ReadonlySet<string>,
	inputs: ReadonlySet<string>,
) {
	yield* validateScope(project, plan);

	const { existingLockfile, projectRoot } = project;
	const previous = existingLockfile.artifacts;
	const next = plan.lockfile.artifacts;
	const required = prerequisites(project, only);
	const pending = new Set<string>();

	const artifacts: Record<string, LockfileArtifact> = { ...previous };
	const writes: PlannedFile[] = [];
	const removals: string[] = [];
	const baseContents: Record<string, string> = {};

	const byPath = new Map(
		Object.entries(previous).map(([id, file]) => [file.path.toLowerCase(), id]),
	);

	const byId = new Map(plan.writes.map((file) => [file.artifactId, file]));
	for (const id of new Set([...Object.keys(previous), ...Object.keys(next)])) {
		const old = previous[id];
		const current = next[id];
		const file = byId.get(id);
		const owners = [
			...new Set([
				...(old?.definitionIds ?? []),
				...(current?.definitionIds ?? []),
			]),
		];

		const selected = owners.some((owner) => only.has(owner));
		const others = owners.filter((owner) => !only.has(owner));
		const changed =
			!old ||
			!current ||
			lastRender(old) !== current.hash ||
			!jsonEqual(old.definitionIds, current.definitionIds);

		if (changed && old && !old.definitionIds.length)
			return yield* fullUpdate(`Forge can't verify ownership of ${old.path}.`);

		if (!selected) {
			if (changed && !old?.detached)
				for (const owner of others) if (required.has(owner)) pending.add(owner);

			continue;
		}

		if (current && file) {
			const other = byPath.get(file.path.toLowerCase());
			if (
				(other !== undefined && other !== id) ||
				(old && old.path !== file.path)
			)
				return yield* fullUpdate(
					`Forge needs to move or replace ${file.path}.`,
				);

			if (!others.length) {
				writes.push(file);
				artifacts[id] = current;
				continue;
			}

			const shared = yield* scopedSurface(
				project,
				only,
				file,
				old,
				current,
				others,
				changed,
			);

			if (shared) {
				writes.push(shared.write);
				artifacts[id] = shared.artifact;
			}
		} else if (old && !old.detached) {
			if (others.length)
				return yield* requiresIds(
					project,
					`Removing ${old.path} affects other contributors.`,
					others,
				);

			if (
				plan.writes.some(
					(write) => write.path.toLowerCase() === old.path.toLowerCase(),
				)
			)
				return yield* fullUpdate(`Forge needs to replace ${old.path}.`);

			removals.push(old.path);
			delete artifacts[id];
		}
	}

	if (pending.size)
		return yield* requiresIds(
			project,
			"The selected addons need pending changes to their prerequisites.",
			[...pending],
		);

	const missing = omittedInputs(inputs, only, next, artifacts);
	if (missing.size)
		return yield* requiresIds(
			project,
			"A derived file depends on changes outside this update.",
			[...missing],
		);

	const updated = new Set(writes.map((write) => write.artifactId));
	for (const [id, artifact] of Object.entries(artifacts)) {
		if (updated.has(id) || !artifact.base) continue;
		baseContents[id] = yield* storedBase(projectRoot, artifact.base.hash);
	}

	return {
		scoped: true,
		manifest: plan.manifest,
		lockfile: { ...existingLockfile, artifacts },
		writes,
		removals,
		baseContents,
	} satisfies ProjectPlan;
});
