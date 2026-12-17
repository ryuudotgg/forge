import { basename, dirname, join, posix, resolve, win32 } from "node:path";
import { Effect, FileSystem, Predicate, Schema } from "effect";
import { minimatch } from "minimatch";
import { parse } from "yaml";
import type { ApplyPlan } from "./apply";
import { hashContent } from "./apply/disk";
import { stagedDeclinedPath } from "./apply/publish";
import { artifactId } from "./artifact-id";
import { parseSemver } from "./cli-version";
import { CommandInterrupted, ForgeError } from "./errors";
import { State, validBaseHash } from "./state";
import {
	type Adoption,
	type ArtifactBase,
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
	scripts: Schema.optional(Schema.Unknown),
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

export const githubCiPaths = {
	workflow: ".github/workflows/ci.yml",
	setup: "tooling/github/setup/action.yml",
};

export const adoptedCiScripts = ["check", "check:ws", "typecheck", "test"];

const checkCiInputs = Effect.fn("Adoption.checkCiInputs")(function* (
	root: string,
) {
	const { packageManager, scripts } = yield* readPackage(root, "package.json");
	if (
		!packageManager?.startsWith("pnpm@") ||
		!parseSemver(packageManager.slice("pnpm@".length))
	)
		return yield* invalid(
			"package.json",
			"Pin packageManager to an exact pnpm version, such as pnpm@10.0.0.",
		);

	if (
		(yield* entry(root, ".nvmrc")) !== "File" ||
		!(yield* read(join(root, ".nvmrc"))).replace(/#.*$/gm, "").trim()
	)
		return yield* invalid(
			".nvmrc",
			"Specify the Node.js version for GitHub CI.",
		);

	if ((yield* entry(root, "pnpm-lock.yaml")) !== "File")
		return yield* invalid(
			"pnpm-lock.yaml",
			"Commit the pnpm lockfile for frozen installs.",
		);

	if (
		!Predicate.isObject(scripts) ||
		!adoptedCiScripts.some((name) => {
			const script = scripts[name];
			return typeof script === "string" && script.trim();
		})
	) {
		const names = new Intl.ListFormat("en", { type: "disjunction" });
		return yield* invalid(
			"package.json",
			`Define at least one root script for GitHub CI. Use ${names.format(adoptedCiScripts)}.`,
		);
	}
});

const tooling = {
	vscode: {
		paths: Object.values(vscodePaths),
		enroll: undefined,
		base: () => undefined,
	},
	"github-ci": {
		paths: Object.values(githubCiPaths),
		enroll: checkCiInputs,
		base: (hash: string): ArtifactBase => ({
			hash,
			mergeKind: "yaml",
		}),
	},
};

type AdoptedAddon = keyof typeof tooling;

export function isAdoptedAddon(id: string): id is AdoptedAddon {
	return Object.hasOwn(tooling, id);
}

function parents(path: string) {
	const directories = [];
	for (let dir = dirname(path); dir !== "."; dir = dirname(dir))
		directories.unshift(dir);

	return directories;
}

const checkOutput = Effect.fn("Adoption.checkOutput")(function* (
	root: string,
	path: string,
	adding: boolean,
	journal: StateBundle | undefined,
) {
	const fs = yield* FileSystem.FileSystem;
	for (const dir of parents(path)) {
		const type = yield* entry(root, dir);
		if (!type) break;
		if (type !== "Directory")
			return yield* invalid(dir, "This path must be a directory.");

		const entries = yield* fs
			.readDirectory(join(root, dirname(dir)))
			.pipe(
				Effect.mapError(() =>
					invalid(dir, "Forge couldn't check the directory name."),
				),
			);
		if (!entries.includes(basename(dir)))
			return yield* invalid(
				dir,
				"Use a directory with this exact capitalization.",
			);

		if (adding && (yield* entry(root, join(dir, "package.json"))))
			return yield* invalid(
				dir,
				"Forge can't add workspace tooling inside an existing package.",
			);
	}

	const existing = yield* entry(root, path);
	if (!adding) return;

	const collision = (file: string) =>
		invalid(
			file,
			"This file already exists. Forge won't take ownership of it.",
		);

	if (
		existing &&
		!journal?.publication?.writes.some((write) => write.path === path)
	)
		return yield* collision(path);

	if (path.endsWith(".yml")) {
		const alternate = path.replace(/\.yml$/, ".yaml");
		if (yield* entry(root, alternate)) return yield* collision(alternate);
	}
});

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
const fileId = (path: string) => artifactId({ kind: "project" }, "file", path);

export const checkAdoption = Effect.fn("Adoption.checkAdoption")(function* (
	adoption: Adoption,
	manifest: Manifest,
	lock: Lockfile,
) {
	const adoptionHash = yield* hashContent(mappingIdentity(adoption));
	if (!manifest.adoption)
		return { adoptionHash, installed: new Set<AdoptedAddon>() };

	if (
		Object.keys(manifest.modules).length ||
		Object.keys(manifest.config).length
	)
		return yield* invalid(
			state,
			"Adopted projects can only manage workspace tooling.",
		);

	const installed = new Set<AdoptedAddon>();
	const expected = new Map<string, AdoptedAddon>();
	for (const { definitionId, targets } of manifest.installs) {
		if (
			!isAdoptedAddon(definitionId) ||
			installed.has(definitionId) ||
			targets.length !== 1 ||
			targets[0]?.kind !== "project"
		)
			return yield* invalid(
				state,
				"Check the installed addons and their workspace targets.",
			);

		installed.add(definitionId);
		for (const path of tooling[definitionId].paths)
			expected.set(path, definitionId);
	}

	const artifacts = Object.entries(lock.artifacts);
	if (
		artifacts.length !== expected.size ||
		artifacts.some(
			([id, file]) =>
				id !== fileId(file.path) ||
				file.kind !== "file" ||
				file.definitionIds.length !== 1 ||
				expected.get(file.path) !== file.definitionIds[0] ||
				file.owner ||
				file.generated ||
				file.update ||
				file.base?.origin,
		)
	)
		return yield* invalid(
			".forge/lock.json",
			"The workspace files don't match this project's installed addons.",
		);

	for (const [, { base }] of artifacts) {
		if (!base) continue;
		if (!validBaseHash(base.hash))
			return yield* invalid(
				".forge/lock.json",
				"The workspace file base hash is invalid.",
			);
	}

	if (lock.adoptionHash !== adoptionHash)
		return yield* invalid(
			state,
			"The adoption mapping doesn't match .forge/lock.json. Restore both state files from the same revision.",
		);

	return { adoptionHash, installed };
});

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

	const { adoptionHash, installed } = yield* checkAdoption(
		adoption,
		manifest,
		lock,
	);

	if (manifest.adoption) {
		for (const { base } of Object.values(lock.artifacts))
			if (base) yield* entry(root, `.forge/bases/${base.hash}`);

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
		installed,
		artifacts: lock.artifacts,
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
				!validBaseHash(hash) || staged !== join(staging, "bases", hash),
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
		...writes.flatMap(({ path }) =>
			parents(path).map((dir) => join(staging, "files", dir)),
		),
		stagedDeclinedPath(staging),
		join(staging, "bases"),
		...bases.flatMap(({ staged, hash }) => [staged, `.forge/bases/${hash}`]),
		...writes.map((write) => write.staged),
	])
		yield* entry(root, path);
});

export type AdoptionChanges = Partial<
	Record<AdoptedAddon, Readonly<Record<string, string>> | null>
>;

export const planAdoption = Effect.fn("Adoption.plan")(function* (
	root: string,
	project: AdoptedProject,
	changes: AdoptionChanges = {},
) {
	const { adoption, adoptionHash, installed, journal } = project;
	const desired = new Set(installed);
	const writes = [];
	const removals = [];
	const baseContents: Record<string, string> = {};
	const artifacts: Record<string, Lockfile["artifacts"][string]> = {};

	for (const [id, file] of Object.entries(project.artifacts)) {
		const [owner] = file.definitionIds;
		if (!owner || !isAdoptedAddon(owner) || changes[owner] !== undefined)
			continue;

		artifacts[id] = file;
		if (file.base)
			baseContents[id] = yield* State.readBase(root, file.base.hash).pipe(
				Effect.mapError(() =>
					invalid(
						file.path,
						"Restore the missing or damaged merge base in .forge/bases/.",
					),
				),
			);
	}

	for (const addon of Object.keys(changes).filter(isAdoptedAddon)) {
		const files = changes[addon];
		if (files === undefined || (files === null && !installed.has(addon)))
			continue;

		if (files === null) desired.delete(addon);
		else desired.add(addon);

		const adding = !installed.has(addon);
		const definition = tooling[addon];
		if (adding && definition.enroll) yield* definition.enroll(root);

		for (const path of definition.paths) {
			yield* checkOutput(root, path, adding, journal);
			if (files === null) {
				removals.push(path);
				continue;
			}

			const content = files[path];
			if (content === undefined)
				return yield* invalid(path, `The ${addon} template is missing.`);

			const id = fileId(path);
			const hash = yield* hashContent(content);
			const base = definition.base(hash);
			writes.push({ path, content, artifactId: id });
			artifacts[id] = {
				path,
				kind: "file",
				definitionIds: [addon],
				hash,
				...(base ? { base } : {}),
			};
		}
	}

	const plan: ApplyPlan = {
		manifest: {
			config: {},
			modules: {},
			adoption,
			installs: Array.from(desired, (definitionId) => ({
				definitionId,
				targets: [{ kind: "project" }],
			})),
		},
		lockfile: { adoptionHash, artifacts },
		baseContents,
		writes,
		removals,
	};

	if (journal) yield* checkRecovery(root, journal, plan);

	return plan;
});
