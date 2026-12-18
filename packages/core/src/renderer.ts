import { Context, Effect, Layer } from "effect";
import { targetKey } from "./artifact-id";
import type {
	FrameworkDefinition,
	ManagedDependenciesSurfaceContribution,
	ManagedJsonSurfaceContribution,
	ManagedLinesSurfaceContribution,
	ManagedScriptsSurfaceContribution,
	ManagedSurfaceName,
	ManagedTextSurfaceContribution,
	ProjectSurfaceName,
} from "./authoring";
import { projectSurfaceNames } from "./authoring";
import type {
	AppConfig,
	DiscoveredModule,
	ModuleId,
	PackageConfig,
} from "./config";
import { ForgeError } from "./errors";
import { formatJson } from "./format/json";
import { mergeJson } from "./merge/json";
import { appendLines } from "./merge/lines";
import { textMergeEligible } from "./merge/text";
import {
	type Dependency,
	type DependencyFormat,
	defaultDependencyFormat,
	dependencyValue,
	filePath,
} from "./operations";
import { packageCells } from "./package-cells";
import { sortPackageJson } from "./sort/package-json";
import type { SurfaceMergeKind, TextMergeKind } from "./state-format";

export interface ProjectBucketTarget {
	readonly kind: "project";
}

export interface ModuleBucketTarget {
	readonly kind: "module";
	readonly moduleId: ModuleId;
}

export type RenderBucket = ProjectBucketTarget | ModuleBucketTarget;

export interface SurfaceRenderContribution {
	readonly bucket: RenderBucket;
	readonly contribution:
		| ManagedDependenciesSurfaceContribution
		| ManagedJsonSurfaceContribution
		| ManagedLinesSurfaceContribution
		| ManagedScriptsSurfaceContribution
		| ManagedTextSurfaceContribution;
	readonly definitionId: string;
	readonly order: number;
}

export interface RenderedArtifact {
	readonly bucket: RenderBucket;
	readonly content: string;
	readonly cells?: Readonly<Record<string, readonly string[]>>;
	readonly definitionIds: ReadonlyArray<string>;
	readonly key: string;
	readonly kind: "surface";
	readonly mergeKind?: SurfaceMergeKind | TextMergeKind;
	readonly path: ReturnType<typeof filePath>;
	readonly update?: "starter";
}

function resolveSurfaceMergeKind(
	path: ReturnType<typeof filePath>,
	tags: ReadonlySet<SurfaceRenderContribution["contribution"]["_tag"]>,
	update: RenderedArtifact["update"],
): SurfaceMergeKind | TextMergeKind | undefined {
	const value = String(path);
	if (value.endsWith("/.env") || value === ".env") return undefined;
	if (tags.has("ManagedTextSurfaceContribution"))
		return textMergeEligible({ path: value, update }) ? "text" : undefined;

	if (tags.has("ManagedLinesSurfaceContribution")) {
		if (value.endsWith("/.gitignore") || value === ".gitignore") return "lines";
		if (value.endsWith("/.gitattributes") || value === ".gitattributes")
			return "lines";

		if (value.endsWith("/.env.example") || value === ".env.example")
			return "env";

		return undefined;
	}

	if (value.endsWith("/tsconfig.json") || value === "tsconfig.json")
		return undefined;

	return "json";
}

function isProjectSurface(
	surface: ManagedSurfaceName,
): surface is ProjectSurfaceName {
	const names: ReadonlyArray<string> = Object.values(projectSurfaceNames);
	return names.includes(surface);
}

function applyDependencies(
	json: Record<string, unknown>,
	dependencies: ReadonlyArray<Dependency>,
	format: DependencyFormat,
): Record<string, unknown> {
	const result = { ...json };
	for (const dep of dependencies) {
		const section = dep.type;
		const existing =
			typeof result[section] === "object" && result[section] !== null
				? (result[section] as Record<string, unknown>)
				: {};

		result[section] = { ...existing, [dep.name]: dependencyValue(dep, format) };
	}

	return result;
}

function applyScripts(
	json: Record<string, unknown>,
	scripts: Record<string, string>,
): Record<string, unknown> {
	const existing =
		typeof json.scripts === "object" && json.scripts !== null
			? (json.scripts as Record<string, unknown>)
			: {};

	return {
		...json,
		scripts: { ...existing, ...scripts },
	};
}

function resolveProjectSurfacePath(surface: ProjectSurfaceName) {
	switch (surface) {
		case "rootPackageJson":
			return filePath("package.json");

		case "rootTsconfig":
			return filePath("tsconfig.json");

		case "workspaceConfig":
			return filePath("turbo.json");

		case "biomeConfig":
			return filePath("biome.json");

		case "oxlintConfig":
			return filePath(".oxlintrc.json");

		case "oxfmtConfig":
			return filePath(".oxfmtrc.json");

		case "gitignore":
			return filePath(".gitignore");

		case "gitattributes":
			return filePath(".gitattributes");

		case "rootEnv":
			return filePath(".env");

		case "rootEnvExample":
			return filePath(".env.example");
	}
}

const listAnd = new Intl.ListFormat("en", {
	style: "long",
	type: "conjunction",
});

function missingSlot(
	module: DiscoveredModule,
	surface: ManagedSurfaceName,
	addons: string,
) {
	return new ForgeError({
		path: module.root,
		message: `${module.root} has no ${surface} slot for ${addons} to write to.`,
	});
}

function resolveAppSurfacePath(
	module: DiscoveredModule & AppConfig,
	surface: ManagedSurfaceName,
	frameworksById: ReadonlyMap<string, FrameworkDefinition>,
	addons: string,
) {
	switch (surface) {
		case "packageJson":
			return filePath(`${module.root}/package.json`);

		case "tsconfig":
			return filePath(`${module.root}/tsconfig.json`);

		case "env":
			return filePath(`${module.root}/.env`);

		case "envExample":
			return filePath(`${module.root}/.env.example`);

		case "frameworkConfig": {
			const framework = frameworksById.get(module.framework);
			if (framework?.configFile)
				return filePath(`${module.root}/${framework.configFile}`);

			throw new ForgeError({
				path: module.root,
				message: `${module.root} uses ${module.framework}, which has no config file for ${addons} to write.`,
			});
		}

		default: {
			const slotPath = module.slots[surface];
			if (!slotPath) throw missingSlot(module, surface, addons);
			return filePath(`${module.root}/${slotPath}`);
		}
	}
}

function resolvePackageSurfacePath(
	module: DiscoveredModule & PackageConfig,
	surface: ManagedSurfaceName,
	addons: string,
) {
	switch (surface) {
		case "packageJson":
			return filePath(`${module.root}/package.json`);

		case "tsconfig":
			return filePath(`${module.root}/tsconfig.json`);

		default: {
			const slotPath = module.slots[surface];
			if (!slotPath) throw missingSlot(module, surface, addons);
			return filePath(`${module.root}/${slotPath}`);
		}
	}
}

function resolveManagedPath(
	surface: ManagedSurfaceName,
	bucket: RenderBucket,
	modulesById: ReadonlyMap<ModuleId, DiscoveredModule>,
	frameworksById: ReadonlyMap<string, FrameworkDefinition>,
	addons: string,
) {
	if (bucket.kind === "project") {
		if (!isProjectSurface(surface))
			throw new ForgeError({
				message: `The ${surface} surface exists only inside a module, so ${addons} can't write it to the whole project.`,
			});

		return resolveProjectSurfacePath(surface);
	}

	const module = modulesById.get(bucket.moduleId);
	if (!module)
		throw new ForgeError({
			message: `The ${surface} surface from ${addons} targets module ${bucket.moduleId}, which this project doesn't have.`,
		});

	if (module.type === "app")
		return resolveAppSurfacePath(module, surface, frameworksById, addons);

	return resolvePackageSurfacePath(module, surface, addons);
}

function sortInputs(inputs: ReadonlyArray<SurfaceRenderContribution>) {
	return [...inputs].sort((left, right) => left.order - right.order);
}

function sortJsonInputs(inputs: ReadonlyArray<SurfaceRenderContribution>) {
	return [...inputs].sort((left, right) => {
		const leftPriority =
			left.contribution._tag === "ManagedJsonSurfaceContribution"
				? (left.contribution.priority ?? 0)
				: 0;

		const rightPriority =
			right.contribution._tag === "ManagedJsonSurfaceContribution"
				? (right.contribution.priority ?? 0)
				: 0;

		return leftPriority - rightPriority || left.order - right.order;
	});
}

function renderTextSurface(
	path: string,
	inputs: ReadonlyArray<SurfaceRenderContribution>,
) {
	const textInputs = sortInputs(inputs)
		.filter(
			(
				input,
			): input is SurfaceRenderContribution & {
				readonly contribution: ManagedTextSurfaceContribution;
			} => input.contribution._tag === "ManagedTextSurfaceContribution",
		)
		.sort(
			(left, right) =>
				(left.contribution.priority ?? 0) - (right.contribution.priority ?? 0),
		);

	const winner = textInputs[textInputs.length - 1];
	if (!winner) return "";

	const topPriority = winner.contribution.priority ?? 0;
	const conflicts = textInputs.filter(
		(input) => (input.contribution.priority ?? 0) === topPriority,
	);

	if (conflicts.length > 1) {
		const addons = [...new Set(conflicts.map((input) => input.definitionId))];
		throw new ForgeError({
			path,
			message: `${path} gets text from ${addons.length === 2 ? "both " : ""}${listAnd.format(addons)} at the same priority.`,
		});
	}

	return winner.contribution.content;
}

function renderLinesSurface(inputs: ReadonlyArray<SurfaceRenderContribution>) {
	let content = "";
	for (const input of sortInputs(inputs))
		if (input.contribution._tag === "ManagedLinesSurfaceContribution")
			content = appendLines(
				content,
				input.contribution.lines,
				input.contribution.section,
				input.contribution.position,
			);

	return content;
}

function packageOwners(
	entries: ReadonlyArray<SurfaceRenderContribution>,
	format: DependencyFormat,
) {
	const owners = new Map<string, Set<string>>();
	for (const { definitionId, contribution } of entries) {
		const value =
			contribution._tag === "ManagedJsonSurfaceContribution"
				? contribution.value
				: contribution._tag === "ManagedScriptsSurfaceContribution"
					? { scripts: contribution.scripts }
					: contribution._tag === "ManagedDependenciesSurfaceContribution"
						? applyDependencies({}, contribution.dependencies, format)
						: {};

		for (const key of packageCells(value).keys()) {
			const ids = owners.get(key) ?? new Set<string>();
			ids.add(definitionId);
			owners.set(key, ids);
		}
	}

	return Object.fromEntries([...owners].map(([key, ids]) => [key, [...ids]]));
}

function renderJsonSurface(
	path: ReturnType<typeof filePath>,
	inputs: ReadonlyArray<SurfaceRenderContribution>,
	format: DependencyFormat,
) {
	let json: Record<string, unknown> = {};
	for (const input of sortJsonInputs(inputs)) {
		switch (input.contribution._tag) {
			case "ManagedJsonSurfaceContribution": {
				json = mergeJson(
					json,
					input.contribution.value,
					input.contribution.strategy ?? "deep",
				);

				break;
			}

			case "ManagedDependenciesSurfaceContribution":
				json = applyDependencies(json, input.contribution.dependencies, format);
				break;

			case "ManagedScriptsSurfaceContribution":
				json = applyScripts(json, input.contribution.scripts);
				break;
		}
	}

	if (path.endsWith("package.json")) json = sortPackageJson(json);

	const compact = !path.endsWith("package.json");
	return formatJson(json, { compact });
}

function renderSurface(
	path: ReturnType<typeof filePath>,
	entries: ReadonlyArray<SurfaceRenderContribution>,
	tags: ReadonlySet<SurfaceRenderContribution["contribution"]["_tag"]>,
	format: DependencyFormat,
) {
	try {
		return tags.has("ManagedTextSurfaceContribution")
			? renderTextSurface(path, entries)
			: tags.has("ManagedLinesSurfaceContribution")
				? renderLinesSurface(entries)
				: renderJsonSurface(path, entries, format);
	} catch (cause) {
		if (cause instanceof ForgeError) throw cause;

		const addons = [...new Set(entries.map((entry) => entry.definitionId))];
		throw new ForgeError({
			path,
			message: `Forge couldn't render ${path} from ${listAnd.format(addons)}: ${cause instanceof Error ? cause.message : String(cause)}`,
			cause,
		});
	}
}

const makeRenderer = Effect.succeed({
	render: (
		inputs: ReadonlyArray<SurfaceRenderContribution>,
		modules: ReadonlyArray<DiscoveredModule>,
		dependencyFormat?: DependencyFormat,
		frameworks: ReadonlyArray<FrameworkDefinition> = [],
	) =>
		Effect.try({
			try: () => {
				const format = dependencyFormat ?? defaultDependencyFormat;
				const modulesById = new Map(
					modules.map((module) => [module.id, module]),
				);

				const frameworksById = new Map(
					frameworks.map((framework) => [framework.id, framework]),
				);

				const groups = new Map<string, SurfaceRenderContribution[]>();
				for (const input of inputs) {
					const key = `${targetKey(input.bucket)}:${input.contribution.surface}`;
					const existing = groups.get(key) ?? [];
					existing.push(input);
					groups.set(key, existing);
				}

				const rendered: RenderedArtifact[] = [];
				for (const entries of groups.values()) {
					const first = entries[0];
					if (!first) continue;

					const definitionIds = [
						...new Set(entries.map((entry) => entry.definitionId)),
					];

					const path = resolveManagedPath(
						first.contribution.surface,
						first.bucket,
						modulesById,
						frameworksById,
						listAnd.format(definitionIds),
					);

					const tags = new Set(entries.map((entry) => entry.contribution._tag));

					const kindCount =
						Number(tags.has("ManagedTextSurfaceContribution")) +
						Number(tags.has("ManagedLinesSurfaceContribution")) +
						Number(
							tags.has("ManagedJsonSurfaceContribution") ||
								tags.has("ManagedDependenciesSurfaceContribution") ||
								tags.has("ManagedScriptsSurfaceContribution"),
						);

					if (kindCount > 1)
						throw new ForgeError({
							path,
							message: `${path} gets different kinds of content from ${listAnd.format(definitionIds)}.`,
						});

					const content = renderSurface(path, entries, tags, format);

					const update = entries.every(
						(entry) =>
							entry.contribution._tag === "ManagedTextSurfaceContribution" &&
							entry.contribution.update === "starter",
					)
						? "starter"
						: undefined;

					const mergeKind = resolveSurfaceMergeKind(path, tags, update);
					rendered.push({
						bucket: first.bucket,
						content,
						...(mergeKind === "json" &&
						definitionIds.length > 1 &&
						(path === "package.json" || path.endsWith("/package.json"))
							? { cells: packageOwners(entries, format) }
							: {}),
						definitionIds,
						key:
							first.bucket.kind === "project"
								? first.contribution.surface
								: `${first.contribution.surface}`,
						kind: "surface",
						...(update === undefined ? {} : { update }),
						...(mergeKind === undefined ? {} : { mergeKind }),
						path,
					});
				}

				return rendered;
			},
			catch: (cause) =>
				cause instanceof ForgeError
					? cause
					: new ForgeError({
							message: `Forge couldn't render the managed files: ${cause instanceof Error ? cause.message : String(cause)}`,
							cause,
						}),
		}),
});

type RendererService = Effect.Success<typeof makeRenderer>;

export class Renderer extends Context.Service<Renderer, RendererService>()(
	"Renderer",
) {
	static readonly Default = Layer.effect(Renderer, makeRenderer);
	static readonly render = (...args: Parameters<RendererService["render"]>) =>
		Renderer.use((service) => service.render(...args));
}
