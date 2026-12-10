import { join, relative, sep } from "node:path";
import { Effect, type FileSystem, Option, Schema } from "effect";
import { hashContentHex } from "./hash";
import type { Lockfile, LockfileArtifact } from "./state-format";

const ignoredDirectories = new Set([
	".cache",
	".expo",
	".forge",
	".git",
	".next",
	".react-router",
	".tanstack",
	".turbo",
	".vercel",
	".yarn",
	"coverage",
	"dist",
	"node_modules",
]);

const dependencySections = [
	"dependencies",
	"devDependencies",
	"peerDependencies",
	"optionalDependencies",
] as const;

const DependencySection = Schema.optional(
	Schema.Record(Schema.String, Schema.Unknown),
);

const PackageDependencies = Schema.fromJsonString(
	Schema.Struct({
		dependencies: DependencySection,
		devDependencies: DependencySection,
		peerDependencies: DependencySection,
		optionalDependencies: DependencySection,
	}),
);

const decodePackageDependencies =
	Schema.decodeUnknownOption(PackageDependencies);

export type ReadBase = (hash: string) => Effect.Effect<string, unknown>;

export interface Declaration {
	readonly section: (typeof dependencySections)[number];
	readonly name: string;
	readonly specifier: string;
}

interface Read {
	readonly content: string | undefined;
	readonly complete: boolean;
}

function readManifest(fs: FileSystem.FileSystem, path: string) {
	return fs.readFileString(path).pipe(
		Effect.map((content): Read => ({ content, complete: true })),
		Effect.catchTag("PlatformError", (cause) =>
			Effect.succeed<Read>({
				content: undefined,
				complete: cause.reason._tag === "NotFound",
			}),
		),
	);
}

function readOptional(fs: FileSystem.FileSystem, path: string) {
	return readManifest(fs, path).pipe(Effect.map((read) => read.content));
}

function hashOf(content: string) {
	return hashContentHex(content, () => undefined).pipe(
		Effect.orElseSucceed(() => undefined),
	);
}

function declarationKey(declaration: Declaration): string {
	return JSON.stringify([
		declaration.section,
		declaration.name,
		declaration.specifier,
	]);
}

export function dependencyDeclarations(
	packageJson: string | undefined,
): ReadonlyArray<Declaration> {
	if (packageJson === undefined) return [];

	return Option.match(decodePackageDependencies(packageJson), {
		onNone: () => [],
		onSome: (manifest) =>
			dependencySections.flatMap((section) =>
				Object.entries(manifest[section] ?? {}).map(([name, specifier]) => ({
					section,
					name,
					specifier: String(specifier),
				})),
			),
	});
}

const defaultWorkspacePatterns = ["apps/*", "packages/*", "tooling/*"];

const RootWorkspaces = Schema.fromJsonString(
	Schema.Struct({
		workspaces: Schema.optional(
			Schema.Union([
				Schema.Array(Schema.String),
				Schema.Struct({
					packages: Schema.optional(Schema.Array(Schema.String)),
				}),
			]),
		),
	}),
);

const decodeRootWorkspaces = Schema.decodeUnknownOption(RootWorkspaces);

const isPatternList = Schema.is(Schema.Array(Schema.String));

function unquotePattern(value: string): string {
	return value.trim().replace(/^(["'])(.*)\1$/, "$2");
}

function flowItems(flow: string): ReadonlyArray<string> {
	const items: string[] = [];

	let current = "";
	let quote: string | undefined;
	let braces = 0;
	for (const character of flow) {
		if (quote !== undefined) {
			if (character === quote) quote = undefined;
		} else if (character === '"' || character === "'") quote = character;
		else if (character === "{") braces++;
		else if (character === "}") braces--;
		else if (character === "," && braces === 0) {
			items.push(current);
			current = "";
			continue;
		}

		current += character;
	}

	return [...items, current];
}

interface Patterns {
	readonly patterns: ReadonlyArray<string>;
	readonly understood: boolean;
}

function pnpmWorkspacePatterns(content: string): Patterns {
	const patterns: string[] = [];

	let declared = false;
	let inPackages = false;
	let flow: string | undefined;
	for (const line of content.split("\n")) {
		if (flow !== undefined) {
			flow += ` ${line.replace(/\s#.*$/, "")}`;
			if (!flow.includes("]")) continue;
		} else if (/^packages:/.test(line)) {
			declared = true;

			const opened = /^packages:\s*\[(.*)$/.exec(line)?.[1];
			inPackages = opened === undefined;
			if (opened === undefined) continue;

			flow = opened.replace(/\s#.*$/, "");
			if (!flow.includes("]")) continue;
		}

		if (flow !== undefined) {
			patterns.push(
				...flowItems(flow.slice(0, flow.lastIndexOf("]")))
					.map(unquotePattern)
					.filter((pattern) => pattern !== ""),
			);

			flow = undefined;
			continue;
		}

		if (/^[^\s-]/.test(line) || /^-\S/.test(line)) {
			inPackages = false;
			continue;
		}

		const item = inPackages
			? /^\s*-\s+("[^"]*"|'[^']*'|[^#\s][^#]*?)\s*(?:#.*)?$/.exec(line)?.[1]
			: undefined;

		if (item !== undefined) patterns.push(unquotePattern(item));
	}

	return { patterns, understood: !declared || patterns.length > 0 };
}

export function workspacePatterns(
	pnpmWorkspace: string | undefined,
	rootPackageJson: string | undefined,
): Patterns {
	const fromPnpm =
		pnpmWorkspace === undefined
			? { patterns: [], understood: true }
			: pnpmWorkspacePatterns(pnpmWorkspace);

	if (fromPnpm.patterns.length > 0) return fromPnpm;

	const workspaces = Option.getOrUndefined(
		decodeRootWorkspaces(rootPackageJson ?? ""),
	)?.workspaces;

	const fromRoot: ReadonlyArray<string> =
		workspaces === undefined
			? []
			: isPatternList(workspaces)
				? workspaces
				: (workspaces.packages ?? []);

	return {
		patterns: fromRoot.length > 0 ? fromRoot : defaultWorkspacePatterns,
		understood: fromPnpm.understood,
	};
}

function balancedBraces(segment: string): boolean {
	let depth = 0;
	for (const character of segment) {
		if (character === "{") depth++;
		if (character === "}") depth--;
		if (depth < 0) return false;
	}

	return depth === 0;
}

function segmentSource(segment: string): string {
	if (!balancedBraces(segment))
		return segment
			.split("")
			.map((character) => character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
			.join("");

	let source = "";
	let braces = 0;
	for (let index = 0; index < segment.length; index++) {
		const character = segment.charAt(index);
		const closing = character === "[" ? segment.indexOf("]", index + 2) : -1;
		if (closing !== -1) {
			const members = segment
				.slice(index + 1, closing)
				.replace(/^!/, "^")
				.replace(/\\/g, "\\\\");

			source += `[${members}]`;
			index = closing;
		} else if (character === "*") source += "[^/]*";
		else if (character === "?") source += "[^/]";
		else if (character === "{") {
			braces++;
			source += "(?:";
		} else if (character === "}" && braces > 0) {
			braces--;
			source += ")";
		} else if (character === "," && braces > 0) source += "|";
		else source += character.replace(/[.+^$()|[\]\\{}]/g, "\\$&");
	}

	return source;
}

function supportedPattern(pattern: string): boolean {
	return !/[@!+*?]\(/.test(pattern.replace(/^!/, ""));
}

function segmentPattern(segment: string): RegExp {
	return new RegExp(`^${segmentSource(segment)}$`);
}

function globPattern(pattern: string): RegExp {
	const body = pattern
		.split("/")
		.map((segment) => (segment === "**" ? ".*" : segmentSource(segment)))
		.join("/");

	return new RegExp(`^${body}$`);
}

function normalize(path: string): string {
	return path.split(sep).join("/");
}

interface Scan {
	readonly paths: ReadonlyArray<string>;
	readonly complete: boolean;
}

function packageJsonPaths(
	fs: FileSystem.FileSystem,
	projectRoot: string,
): Effect.Effect<Scan> {
	return Effect.gen(function* () {
		let complete = true;

		const root = yield* fs
			.realPath(projectRoot)
			.pipe(Effect.orElseSucceed(() => projectRoot));

		const canonical = (path: string) =>
			fs.realPath(path).pipe(
				Effect.map((resolved): string | undefined =>
					resolved === root || resolved.startsWith(`${root}${sep}`)
						? resolved
						: undefined,
				),
				Effect.catchTag("PlatformError", (cause) => {
					if (cause.reason._tag !== "NotFound") complete = false;
					return Effect.succeed(undefined);
				}),
			);

		const readContained = (path: string) =>
			Effect.gen(function* () {
				if ((yield* canonical(path)) === undefined) return undefined;

				const read = yield* readManifest(fs, path);
				if (!read.complete) complete = false;

				return read.content;
			});

		const layout = workspacePatterns(
			yield* readContained(join(projectRoot, "pnpm-workspace.yaml")),
			yield* readContained(join(projectRoot, "package.json")),
		);

		if (!layout.understood || !layout.patterns.every(supportedPattern))
			complete = false;

		const patterns = layout.patterns;
		const probe = (path: string) =>
			fs.stat(path).pipe(
				Effect.catchTag("PlatformError", (cause) => {
					if (cause.reason._tag !== "NotFound") complete = false;
					return Effect.succeed(undefined);
				}),
			);

		const excluded = patterns
			.filter((pattern) => pattern.startsWith("!"))
			.map((pattern) => globPattern(pattern.slice(1).replace(/^\.\//, "")));

		const childDirectories = (directory: string) =>
			Effect.gen(function* () {
				const entries = yield* fs.readDirectory(directory).pipe(
					Effect.catchTag("PlatformError", (cause) => {
						if (cause.reason._tag !== "NotFound") complete = false;
						return Effect.succeed<ReadonlyArray<string>>([]);
					}),
				);

				const children: string[] = [];
				for (const entry of entries) {
					if (ignoredDirectories.has(entry)) continue;
					const stat = yield* probe(join(directory, entry));
					if (stat?.type === "Directory") children.push(entry);
				}

				return children;
			});

		const expand = (
			directory: string,
			segments: ReadonlyArray<string>,
			ancestors: ReadonlySet<string>,
		): Effect.Effect<ReadonlyArray<string>> =>
			Effect.gen(function* () {
				const resolved = yield* canonical(directory);
				if (resolved === undefined || ancestors.has(resolved)) return [];

				const [segment, ...rest] = segments;
				if (segment === undefined) return [directory];

				const below = new Set([...ancestors, resolved]);

				if (segment === "**") {
					const nested = yield* Effect.forEach(
						yield* childDirectories(directory),
						(child) => expand(join(directory, child), segments, below),
					);

					return [
						...(yield* expand(directory, rest, ancestors)),
						...nested.flat(),
					];
				}

				const matcher = segmentPattern(segment);
				const children = /[*?{[]/.test(segment)
					? (yield* childDirectories(directory)).filter((child) =>
							matcher.test(child),
						)
					: [segment];

				const expanded = yield* Effect.forEach(children, (child) =>
					expand(join(directory, child), rest, below),
				);

				return expanded.flat();
			});

		const directories = yield* Effect.forEach(
			patterns.filter((pattern) => !pattern.startsWith("!")),
			(pattern) =>
				expand(
					projectRoot,
					pattern
						.replace(/^\.\//, "")
						.split("/")
						.filter((segment) => segment !== ""),
					new Set(),
				),
		);

		const paths = new Set<string>();
		for (const directory of [projectRoot, ...directories.flat()]) {
			const relativeDirectory = normalize(relative(projectRoot, directory));
			if (
				relativeDirectory !== "" &&
				excluded.some((pattern) => pattern.test(relativeDirectory))
			)
				continue;

			const manifest = join(directory, "package.json");
			const stat = yield* probe(manifest);
			if (stat?.type === "File" && (yield* canonical(manifest)) !== undefined)
				paths.add(normalize(relative(projectRoot, manifest)));
		}

		return { paths: [...paths], complete };
	});
}

function artifactAt(
	lockfile: Lockfile,
	path: string,
): LockfileArtifact | undefined {
	return Object.values(lockfile.artifacts).find(
		(candidate) => candidate.path === path,
	);
}

export const previousRender = Effect.fn("WorkspaceReferences.previousRender")(
	function* (
		fs: FileSystem.FileSystem,
		readBase: ReadBase,
		projectRoot: string,
		lockfile: Lockfile,
		path: string,
	) {
		const artifact = artifactAt(lockfile, path);
		if (artifact === undefined || artifact.owner === "user") return undefined;
		if (artifact.base?.origin === "adopted") return undefined;

		const rendered = artifact.base?.hash ?? artifact.hash;
		const stored =
			artifact.base === undefined
				? undefined
				: yield* readBase(artifact.base.hash).pipe(
						Effect.orElseSucceed((): string | undefined => undefined),
					);

		if (stored !== undefined) return stored;

		const root = yield* fs
			.realPath(projectRoot)
			.pipe(Effect.orElseSucceed(() => projectRoot));

		const resolved = yield* fs
			.realPath(join(projectRoot, path))
			.pipe(Effect.orElseSucceed(() => undefined));

		if (resolved === undefined || !resolved.startsWith(`${root}${sep}`))
			return undefined;

		const onDisk = yield* readOptional(fs, resolved);
		if (onDisk === undefined) return undefined;

		return (yield* hashOf(onDisk)) === rendered ? onDisk : undefined;
	},
);

export interface UserReferences {
	readonly names: ReadonlySet<string>;
	readonly complete: boolean;
}

function leavesWithItsRoot(
	artifact: LockfileArtifact | undefined,
	hash: string | undefined,
): boolean {
	return (
		artifact !== undefined &&
		artifact.owner !== "user" &&
		artifact.base?.origin !== "adopted" &&
		hash === artifact.hash &&
		(artifact.base === undefined || artifact.base.hash === hash)
	);
}

export const readUserReferences = Effect.fn(
	"WorkspaceReferences.readUserReferences",
)(function* (
	fs: FileSystem.FileSystem,
	readBase: ReadBase,
	projectRoot: string,
	lockfile: Lockfile,
	removedRoots: ReadonlyArray<string>,
) {
	const names = new Set<string>();
	const scan = yield* packageJsonPaths(fs, projectRoot);

	let complete = scan.complete;
	for (const path of scan.paths) {
		const read = yield* readManifest(fs, join(projectRoot, path));
		if (!read.complete) complete = false;

		const removed = removedRoots.some((root) => path.startsWith(`${root}/`));
		const hash =
			read.content === undefined ? undefined : yield* hashOf(read.content);

		if (removed && leavesWithItsRoot(artifactAt(lockfile, path), hash))
			continue;

		const forgeWrote = removed
			? new Set<string>()
			: new Set(
					dependencyDeclarations(
						yield* previousRender(fs, readBase, projectRoot, lockfile, path),
					).map(declarationKey),
				);

		for (const declaration of dependencyDeclarations(read.content))
			if (!forgeWrote.has(declarationKey(declaration)))
				names.add(declaration.name);
	}

	return { names, complete } satisfies UserReferences;
});
