import { dirname, join, relative } from "node:path";
import {
	Context,
	Effect,
	FileSystem,
	Layer,
	type PlatformError,
	Schema,
} from "effect";
import type { Effect as EffectType } from "effect/Effect";
import { ForgeError, formatCause } from "./errors";
import { formatJson } from "./format/json";
import { decodeJsonString } from "./json";

export const MODULE_CONFIG_FILE = "forge.json";

const MODULE_ID_LENGTH = 5;
const MODULE_ID_ATTEMPTS = 32;
const MODULE_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz";

const GITIGNORED_NESTED_DIRS = [
	".cache",
	".expo",
	".next",
	".react-router",
	".tanstack",
	".turbo",
	".vercel",
	"coverage",
	"dist",
	"node_modules",
] as const;

// Real packages are named build or out often enough that only the root copies are output.
const GITIGNORED_ROOT_DIRS = ["build", "out"] as const;

export const GITIGNORED_MODULE_DIRS = [
	...GITIGNORED_NESTED_DIRS,
	...GITIGNORED_ROOT_DIRS,
];

const MODULE_IGNORED_DIRS = new Set<string>([
	...GITIGNORED_NESTED_DIRS,
	".forge",
	".git",
	".yarn",
]);

const ROOT_IGNORED_DIRS = new Set<string>(GITIGNORED_ROOT_DIRS);

export const ModuleIdSchema = Schema.String.check(
	Schema.isPattern(new RegExp(`^[a-z]{${String(MODULE_ID_LENGTH)}}$`), {
		expected: `a string matching the pattern ^[a-z]{${String(MODULE_ID_LENGTH)}}$`,
	}),
);

export type ModuleId = typeof ModuleIdSchema.Type;

export const TemplateSchema = Schema.Struct({
	id: Schema.String,
	version: Schema.Int.check(Schema.isGreaterThan(0)),
});

export type Template = typeof TemplateSchema.Type;

export const SlotsSchema = Schema.Record(Schema.String, Schema.String);

export type Slots = typeof SlotsSchema.Type;

export const AppConfigSchema = Schema.Struct({
	id: ModuleIdSchema,
	type: Schema.Literal("app"),
	framework: Schema.String,
	role: Schema.optional(Schema.Literal("primary")),
	template: TemplateSchema,
	slots: SlotsSchema,
});

export type AppConfig = typeof AppConfigSchema.Type;

export const PackageConfigSchema = Schema.Struct({
	id: ModuleIdSchema,
	type: Schema.Literal("package"),
	packageType: Schema.String,
	template: TemplateSchema,
	capabilities: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefault(Effect.succeed([])),
	),
	slots: SlotsSchema,
});

export type PackageConfig = typeof PackageConfigSchema.Type;

export const ConfigSchema = Schema.Union([
	AppConfigSchema,
	PackageConfigSchema,
]);

export type Config = typeof ConfigSchema.Type;

export type DiscoveredModule = Config & {
	readonly packageName?: string;
	readonly root: string;
};

function moduleConfigPath(moduleRoot: string) {
	return join(moduleRoot, MODULE_CONFIG_FILE);
}

function randomModuleId() {
	const values = crypto.getRandomValues(new Uint32Array(MODULE_ID_LENGTH));
	return values.reduce((result, value) => {
		const index = value % MODULE_ID_ALPHABET.length;
		const char = MODULE_ID_ALPHABET[index] ?? "a";
		return result + char;
	}, "");
}

function normalizeRelativePath(projectRoot: string, path: string) {
	const normalized = relative(projectRoot, path);
	return normalized === "" ? "." : normalized;
}

function maybeReadPackageName(
	fs: FileSystem.FileSystem,
	moduleRoot: string,
): EffectType<string | undefined> {
	return Effect.gen(function* () {
		const packageJsonPath = join(moduleRoot, "package.json");
		const exists = yield* fs
			.exists(packageJsonPath)
			.pipe(Effect.orElseSucceed(() => false));

		if (!exists) return undefined;

		const raw = yield* fs
			.readFileString(packageJsonPath)
			.pipe(Effect.orElseSucceed(() => ""));

		if (raw === "") return undefined;

		const parsed = yield* decodeJsonString(
			raw,
			Schema.Struct({ name: Schema.optional(Schema.String) }),
			{ onParseError: () => undefined, onValidationError: () => undefined },
		).pipe(Effect.orElseSucceed(() => undefined));

		return parsed?.name;
	});
}

function scanModuleRoots(
	fs: FileSystem.FileSystem,
	projectRoot: string,
	currentPath: string,
): EffectType<string[], PlatformError.PlatformError> {
	return Effect.gen(function* () {
		const entries = yield* fs
			.readDirectory(currentPath)
			.pipe(
				Effect.catchTag("PlatformError", (cause) =>
					cause.reason._tag === "BadArgument"
						? Effect.fail(cause)
						: Effect.succeed<Array<string>>([]),
				),
			);

		const roots: string[] = [];
		if (entries.includes(MODULE_CONFIG_FILE)) roots.push(currentPath);

		const atRoot = currentPath === projectRoot;
		for (const entry of entries) {
			if (entry === MODULE_CONFIG_FILE || MODULE_IGNORED_DIRS.has(entry))
				continue;

			if (atRoot && ROOT_IGNORED_DIRS.has(entry)) continue;

			const fullPath = join(currentPath, entry);
			const stat = yield* fs
				.stat(fullPath)
				.pipe(
					Effect.catchTag("PlatformError", (cause) =>
						cause.reason._tag === "BadArgument"
							? Effect.fail(cause)
							: Effect.succeed(null),
					),
				);

			if (!stat?.type || stat.type !== "Directory") continue;
			if (relative(projectRoot, fullPath).startsWith("..")) continue;

			roots.push(...(yield* scanModuleRoots(fs, projectRoot, fullPath)));
		}

		return roots;
	});
}

const makeConfigStore = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;

	const read = Effect.fn("ConfigStore.read")(function* (moduleRoot: string) {
		const path = moduleConfigPath(moduleRoot);
		const exists = yield* fs.exists(path).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path,
						message: `Module Config Read Failed: ${path}`,
						cause,
					}),
			),
		);

		if (!exists)
			return yield* new ForgeError({
				path,
				message: `Module Config Not Found: ${path}`,
			});

		const raw = yield* fs.readFileString(path).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path,
						message: `Module Config Read Failed: ${path}`,
						cause,
					}),
			),
		);

		return yield* decodeJsonString(raw, ConfigSchema, {
			onParseError: (detail, cause) =>
				new ForgeError({
					path,
					message: `Module Config Parse Failed: ${path}: ${detail}`,
					cause,
				}),

			onValidationError: (issues, cause) =>
				new ForgeError({
					path,
					message: `Invalid Module Config: ${path}\n${issues.map((issue) => `  ${issue}`).join("\n")}`,
					cause,
				}),
		});
	});

	const write = Effect.fn("ConfigStore.write")(function* (
		moduleRoot: string,
		config: Config,
	) {
		const path = moduleConfigPath(moduleRoot);
		const dir = dirname(path);

		yield* fs.makeDirectory(dir, { recursive: true }).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path,
						message: `Module Config Directory Failed: ${path}`,
						cause,
					}),
			),
		);

		yield* fs
			.writeFileString(path, formatJson(config, { compact: false }))
			.pipe(
				Effect.mapError(
					(cause) =>
						new ForgeError({
							path,
							message: `Module Config Write Failed: ${path}`,
							cause,
						}),
				),
			);
	});

	const discover = Effect.fn("ConfigStore.discover")(function* (
		projectRoot: string,
	) {
		const roots = yield* scanModuleRoots(fs, projectRoot, projectRoot).pipe(
			Effect.mapError(
				(cause) =>
					new ForgeError({
						path: projectRoot,
						message: `Module Discovery Failed: ${formatCause(cause)}`,
						cause,
					}),
			),
		);

		roots.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

		const discovered = yield* Effect.forEach(roots, (moduleRoot) =>
			Effect.gen(function* () {
				const config = yield* read(moduleRoot);
				const packageName = yield* maybeReadPackageName(fs, moduleRoot);
				return {
					...config,
					root: normalizeRelativePath(projectRoot, moduleRoot),
					...(packageName ? { packageName } : {}),
				} satisfies DiscoveredModule;
			}),
		);

		const seen = new Map<string, string>();
		for (const module of discovered) {
			const configPath = join(module.root, MODULE_CONFIG_FILE);
			const existing = seen.get(module.id);
			if (existing)
				return yield* new ForgeError({
					path: configPath,
					message: `${existing} and ${configPath} both use module id "${module.id}". Delete the copy, or give it its own five letter id.`,
				});

			seen.set(module.id, configPath);
		}

		return discovered;
	});

	const generateId = Effect.fn("ConfigStore.generateId")(function* (
		usedIds: ReadonlySet<string>,
	) {
		for (let attempt = 0; attempt < MODULE_ID_ATTEMPTS; attempt++) {
			const id = randomModuleId();
			if (!usedIds.has(id)) return ModuleIdSchema.make(id);
		}

		return yield* new ForgeError({ message: "Module Id Generation Failed" });
	});

	return { discover, generateId, read, write };
});

type ConfigStoreService = Effect.Success<typeof makeConfigStore>;

export class ConfigStore extends Context.Service<
	ConfigStore,
	ConfigStoreService
>()("ConfigStore") {
	static readonly Default = Layer.effect(ConfigStore, makeConfigStore);
	static readonly discover = (
		...args: Parameters<ConfigStoreService["discover"]>
	) => ConfigStore.use((service) => service.discover(...args));
	static readonly generateId = (
		...args: Parameters<ConfigStoreService["generateId"]>
	) => ConfigStore.use((service) => service.generateId(...args));
	static readonly read = (...args: Parameters<ConfigStoreService["read"]>) =>
		ConfigStore.use((service) => service.read(...args));
	static readonly write = (...args: Parameters<ConfigStoreService["write"]>) =>
		ConfigStore.use((service) => service.write(...args));
}
