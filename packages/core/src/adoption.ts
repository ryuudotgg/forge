import { basename, dirname, join, posix, resolve, win32 } from "node:path";
import { Effect, FileSystem, Schema } from "effect";
import { minimatch } from "minimatch";
import { parse } from "yaml";
import type { ApplyPlan } from "./apply";
import { hashContent } from "./apply/disk";
import { stagedDeclinedPath } from "./apply/publish";
import { artifactId } from "./artifact-id";
import { CommandInterrupted, ForgeError } from "./errors";
import { State } from "./state";
import {
	type Adoption,
	type Lockfile,
	type Manifest,
	MappingSchema,
	type StateBundle,
} from "./state-format";

const MappingFile = Schema.Struct({
	modules: Schema.NonEmptyArray(MappingSchema),
});

const Workspace = Schema.Struct({
	packages: Schema.optional(Schema.Array(Schema.String)),
});

const Package = Schema.Struct({
	name: Schema.optional(Schema.NonEmptyString.check(Schema.isTrimmed())),
	packageManager: Schema.optional(Schema.String),
	dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

function invalid(path: string, message: string) {
	return new ForgeError({ path, message: `${path}: ${message}` });
}

const entry = Effect.fn("Adoption.entry")(function* (
	root: string,
	path: string,
) {
	const fs = yield* FileSystem.FileSystem;
	const info = yield* fs
		.lstat(join(root, path))
		.pipe(
			Effect.catchTag("PlatformError", (error) =>
				error.reason._tag === "NotFound"
					? Effect.undefined
					: Effect.fail(invalid(path, "We couldn't inspect this path.")),
			),
		);

	if (info?.type === "SymbolicLink")
		return yield* invalid(path, "Forge can't use a symlink here.");

	return info?.type;
});

const read = Effect.fn("Adoption.read")(function* (path: string) {
	const fs = yield* FileSystem.FileSystem;
	return yield* fs
		.readFileString(path)
		.pipe(Effect.mapError(() => invalid(path, "We couldn't read this file.")));
});

const readPackage = Effect.fn("Adoption.readPackage")(function* (
	root: string,
	path: string,
) {
	if ((yield* entry(root, path)) !== "File")
		return yield* invalid(path, "This package.json file is missing.");

	const raw = yield* read(join(root, path));
	return yield* Schema.decodeEffect(Schema.fromJsonString(Package))(raw).pipe(
		Effect.mapError((error) =>
			invalid(
				path,
				`Check the package name and dependencies. ${error.message}`,
			),
		),
	);
});

function defaultWorkspacePatterns(packageManager: string | undefined) {
	const beforePnpm10_5 = /^pnpm@(?:[1-9]\.\d+|10\.[0-4])\.\d+(?:[+-].*)?$/;
	return beforePnpm10_5.test(packageManager ?? "") ? ["**"] : [];
}

const workspace = Effect.fn("Adoption.workspace")(function* (root: string) {
	const pkg = yield* readPackage(root, "package.json");
	if (
		pkg.packageManager !== undefined &&
		!/^pnpm(?:@.+)?$/.test(pkg.packageManager)
	)
		return yield* invalid(
			"package.json",
			`Forge can only adopt pnpm workspaces. This project uses ${pkg.packageManager}.`,
		);

	const path = "pnpm-workspace.yaml";
	if ((yield* entry(root, path)) !== "File")
		return yield* invalid(
			path,
			"Run forge init from the root of a pnpm workspace.",
		);

	const raw = yield* read(join(root, path));
	const problem = () =>
		invalid(
			path,
			"Declare the workspace packages as a list of paths or patterns.",
		);

	const { packages } = yield* Effect.try({
		try: (): unknown => parse(raw),
		catch: problem,
	}).pipe(
		Effect.flatMap(Schema.decodeUnknownEffect(Workspace)),
		Effect.mapError(problem),
	);

	return {
		name: pkg.name ?? null,
		packages: packages ?? defaultWorkspacePatterns(pkg.packageManager),
	};
});

function member(path: string, patterns: readonly string[]) {
	if (path.split("/").includes("bower_components")) return false;

	let included = false;
	for (const pattern of patterns) {
		const glob = pattern
			.replace(/^!/, "")
			.replace(/^\.\//, "")
			.replace(/\/$/, "");

		if (!minimatch(path, glob, { nonegate: true, nocomment: true })) continue;
		if (pattern.startsWith("!")) return false;

		included = true;
	}

	return included;
}

const resolveMapping = Effect.fn("Adoption.resolveMapping")(function* (
	root: string,
	mappings: typeof MappingFile.Type.modules,
) {
	const { name, packages } = yield* workspace(root);
	const fs = yield* FileSystem.FileSystem;
	const realRoot = yield* fs
		.realPath(root)
		.pipe(
			Effect.mapError(() =>
				invalid(root, "We couldn't resolve the workspace root."),
			),
		);

	const paths = new Set<string>();
	const names = new Set([name]);

	const modules = yield* Effect.forEach(
		mappings,
		Effect.fn(function* ({ path, framework }) {
			const parts = path.split("/");
			if (
				win32.isAbsolute(path) ||
				/[:\\\0]/.test(path) ||
				parts.some(
					(part) =>
						!part ||
						part === "." ||
						part === ".." ||
						[".forge", ".vscode", ".git", "node_modules"].includes(
							part.toLowerCase(),
						),
				)
			)
				return yield* invalid(
					path || "modules.path",
					"Use a relative workspace package path without . or .. segments.",
				);

			const key = path.toLowerCase();
			for (const other of paths) {
				if (other === key)
					return yield* invalid(path, "This module path is duplicated.");

				if (other.startsWith(`${key}/`) || key.startsWith(`${other}/`))
					return yield* invalid(
						path,
						`Module paths can't be nested inside each other (${other}).`,
					);
			}

			paths.add(key);

			let parent = "";
			for (const part of parts) {
				parent = posix.join(parent, part);
				if ((yield* entry(root, parent)) !== "Directory")
					return yield* invalid(parent, "This module directory is missing.");
			}

			const resolved = yield* fs
				.realPath(join(root, path))
				.pipe(
					Effect.mapError(() =>
						invalid(path, "We couldn't resolve this package."),
					),
				);

			if (resolved !== join(realRoot, path))
				return yield* invalid(
					path,
					"Use the exact package path, including its capitalization, without symlinks.",
				);

			if (!member(path, packages))
				return yield* invalid(
					path,
					"This path isn't a package in pnpm-workspace.yaml.",
				);

			const file = `${path}/package.json`;
			const pkg = yield* readPackage(root, file);
			if (!pkg.name)
				return yield* invalid(file, "Give this package a unique name.");

			if (names.has(pkg.name))
				return yield* invalid(
					file,
					`The package name ${pkg.name} is duplicated.`,
				);

			names.add(pkg.name);

			const dependency = framework === "nextjs" ? "next" : "hono";
			if (!pkg.dependencies?.[dependency]?.trim())
				return yield* invalid(
					file,
					`${framework} requires ${dependency} as a direct dependency.`,
				);

			return { path, framework, id: pkg.name };
		}),
	);

	return { name, modules } satisfies Adoption;
});

export const readAdoption = Effect.fn("Adoption.readAdoption")(function* (
	root: string,
	file: string,
) {
	const raw = yield* read(resolve(root, file));
	const mapping = yield* Schema.decodeEffect(
		Schema.fromJsonString(MappingFile),
	)(raw, { onExcessProperty: "error" }).pipe(
		Effect.mapError((error) =>
			invalid(
				file,
				`Provide a nonempty modules list with a path and framework for each package. ${error.message}`,
			),
		),
	);

	return yield* resolveMapping(root, mapping.modules);
});

export const vscodePaths = {
	extensions: ".vscode/extensions.json",
	settings: ".vscode/settings.json",
};

const editors = Object.values(vscodePaths);

function mappingIdentity({ name, modules }: Adoption) {
	return JSON.stringify({
		name,
		modules: modules.map(({ path, framework, id }) => ({
			path,
			framework,
			id,
		})),
	});
}

const state = ".forge/manifest.json";
const editorId = (path: string) =>
	artifactId({ kind: "project" }, "file", path);

function checkOwnership(manifest: Manifest, lock: Lockfile) {
	const [install] = manifest.installs;
	const artifacts = Object.entries(lock.artifacts);

	if (
		Object.keys(manifest.modules).length ||
		Object.keys(manifest.config).length ||
		manifest.installs.length > 1 ||
		(install &&
			(install.definitionId !== "vscode" ||
				install.targets.length !== 1 ||
				install.targets[0]?.kind !== "project"))
	)
		return invalid(
			state,
			"Adopted projects can only manage VS Code at the workspace root.",
		);

	if (
		artifacts.length !== (install ? editors.length : 0) ||
		artifacts.some(
			([id, file]) =>
				!editors.includes(file.path) ||
				id !== editorId(file.path) ||
				file.definitionIds.length !== 1 ||
				file.definitionIds[0] !== "vscode",
		)
	)
		return invalid(
			".forge/lock.json",
			"The editor files don't match this project's installed addons.",
		);

	return undefined;
}

export const adoptedProject = Effect.fn("Adoption.adoptedProject")(function* (
	root: string,
	init?: Adoption,
) {
	const directory = yield* entry(root, ".forge");
	if (!directory && !init) return undefined;

	for (const path of [
		".forge/manifest.json",
		".forge/lock.json",
		".forge/state.json",
	])
		yield* entry(root, path);

	const journal = yield* State.readStateBundle(root);
	const manifest =
		journal?.manifest ?? (yield* State.readManifestOrDefault(root));

	const adoption = manifest.adoption ?? init;
	const lock = journal?.lockfile ?? (yield* State.readLockfile(root));
	if (!adoption) {
		if (lock.adoptionHash !== undefined)
			return yield* invalid(state, "The adoption mapping is missing.");

		return undefined;
	}

	yield* State.refuseOlderCli(root, manifest);

	for (const path of [".forge/bases", ".forge/declined"])
		yield* entry(root, path);

	const adoptionHash = yield* hashContent(mappingIdentity(adoption));
	if (manifest.adoption) {
		const issue = checkOwnership(manifest, lock);
		if (issue) return yield* issue;

		if (lock.adoptionHash !== adoptionHash)
			return yield* invalid(
				state,
				"The adoption mapping doesn't match .forge/lock.json. Restore both state files from the same revision.",
			);

		const current = yield* resolveMapping(root, adoption.modules);
		if (current.name !== adoption.name)
			return yield* invalid(
				"package.json",
				adoption.name === null
					? "Remove the name field. This workspace had no name when Forge recorded the mapping."
					: `Restore the workspace name ${adoption.name} recorded in the adoption mapping.`,
			);

		for (const [index, module] of adoption.modules.entries())
			if (current.modules[index]?.id !== module.id)
				return yield* invalid(
					`${module.path}/package.json`,
					`Restore the package name ${module.id} recorded in the adoption mapping.`,
				);

		if (init && mappingIdentity(init) !== mappingIdentity(adoption))
			return yield* invalid(
				state,
				"This project already has a different adoption mapping.",
			);
	} else if (directory && journal?.command?.[0] !== "init") {
		const fs = yield* FileSystem.FileSystem;
		const existing = yield* fs
			.readDirectory(join(root, ".forge"))
			.pipe(
				Effect.mapError(() =>
					invalid(".forge", "We couldn't read the state directory."),
				),
			);

		const conflict = existing.find(
			(name) => name !== "command.lock" && !/^\.staging-\d+-/.test(name),
		);

		if (conflict)
			return yield* invalid(
				`.forge/${conflict}`,
				"This workspace already has Forge state.",
			);
	}

	return {
		adoption,
		adoptionHash,
		ownedEditors: manifest.adoption
			? editors.filter((path) => Object.hasOwn(lock.artifacts, editorId(path)))
			: [],
		initialized: !!manifest.adoption,
		journal,
	};
});

type AdoptedProject = NonNullable<
	Effect.Success<ReturnType<typeof adoptedProject>>
>;

const checkRecovery = Effect.fn("Adoption.checkRecovery")(function* (
	root: string,
	journal: StateBundle,
	plan: ApplyPlan,
) {
	const publication = journal.publication;
	const interrupted = new CommandInterrupted({ filePath: ".forge/state.json" });
	if (!publication || !journal.target || publication.moves.length)
		return yield* interrupted;

	const { staging, writes, removals, bases, declined } = publication;
	if (
		dirname(staging) !== ".forge" ||
		!/^\.staging-\d+-/.test(basename(staging)) ||
		publication.manifest !== join(staging, "state/manifest.json") ||
		publication.lockfile !== join(staging, "state/lock.json") ||
		(declined !== undefined && declined !== stagedDeclinedPath(staging)) ||
		bases.some(
			({ hash, staged }) =>
				!/^[a-f0-9]{64}$/.test(hash) || staged !== join(staging, "bases", hash),
		) ||
		writes.some(
			(write) =>
				write.staged !== join(staging, "files", write.path) ||
				!plan.writes.some((file) => file.path === write.path),
		) ||
		removals.some((removal) => !plan.removals.includes(removal.path))
	)
		return yield* interrupted;

	for (const path of [
		staging,
		join(staging, "state"),
		publication.manifest,
		publication.lockfile,
		join(staging, "files"),
		join(staging, "files/.vscode"),
		stagedDeclinedPath(staging),
		join(staging, "bases"),
		...bases.flatMap(({ staged, hash }) => [staged, `.forge/bases/${hash}`]),
		...writes.map((write) => write.staged),
	])
		yield* entry(root, path);
});

export const planAdoption = Effect.fn("Adoption.plan")(function* (
	root: string,
	project: AdoptedProject,
	files: Readonly<Record<string, string>> | undefined,
) {
	const { adoption, adoptionHash, ownedEditors, journal } = project;
	const manifest: Manifest = {
		config: {},
		modules: {},
		adoption,
		installs: files
			? [{ definitionId: "vscode", targets: [{ kind: "project" }] }]
			: [],
	};

	const writes = [];
	const artifacts: Record<string, Lockfile["artifacts"][string]> = {};
	if (ownedEditors.length || files) {
		yield* entry(root, ".vscode");

		for (const path of editors) {
			const exists = yield* entry(root, path);
			if (
				exists &&
				!ownedEditors.includes(path) &&
				!journal?.publication?.writes.some((write) => write.path === path)
			)
				return yield* invalid(
					path,
					"This file already exists. Forge won't take ownership of it.",
				);

			if (!files) continue;

			const content = files[path];
			if (content === undefined)
				return yield* invalid(path, "The VS Code template is missing.");

			const id = editorId(path);
			writes.push({ path, content, artifactId: id });
			artifacts[id] = {
				path,
				kind: "file",
				hash: yield* hashContent(content),
				definitionIds: ["vscode"],
			};
		}
	}

	const plan: ApplyPlan = {
		manifest,
		lockfile: { adoptionHash, artifacts },
		writes,
		removals: files ? [] : ownedEditors,
	};

	if (journal) yield* checkRecovery(root, journal, plan);

	return plan;
});
