import { Effect, Option, Schema, SchemaTransformation } from "effect";
import { ImportRecordSchema } from "./addon-descriptor";
import { artifactId, artifactIdParts } from "./artifact-id";
import { ModuleIdSchema } from "./config";
import { packageManagers, runtimes } from "./environment";
import {
	ForgeError,
	UNKNOWN_STATE_VERSION_MESSAGE,
	UnknownStateVersion,
} from "./errors";
import {
	decodeJsonValue,
	type FormattedSchemaIssue,
	parseJsonString,
} from "./json";

const STATE_SCHEMA_VERSION = 2;
const ADOPTED_VERSION = 3;
const IMPORT_VERSION = 4;
const DETACHED_VERSION = 5;
const PACKAGE_KEYS_VERSION = 6;

const knownStateVersion = {
	message: UNKNOWN_STATE_VERSION_MESSAGE,
	messageMissingKey: UNKNOWN_STATE_VERSION_MESSAGE,
};

const StateSchemaVersion = Schema.Literals([
	1,
	STATE_SCHEMA_VERSION,
	ADOPTED_VERSION,
	IMPORT_VERSION,
])
	.annotate(knownStateVersion)
	.pipe(
		Schema.annotateKey({
			messageMissingKey: UNKNOWN_STATE_VERSION_MESSAGE,
		}),
	);

const StateFileVersionSchema = Schema.Struct({
	schemaVersion: StateSchemaVersion,
});

const LockfileVersionSchema = Schema.Struct({
	schemaVersion: Schema.Literals([
		1,
		STATE_SCHEMA_VERSION,
		ADOPTED_VERSION,
		DETACHED_VERSION,
		PACKAGE_KEYS_VERSION,
	]).annotate(knownStateVersion),
});

const StateBundleVersionSchema = Schema.Struct({
	lockfile: LockfileVersionSchema,
	manifest: StateFileVersionSchema,
});

export const ManifestCliVersionSchema = Schema.Struct({
	cliVersion: Schema.String,
});

export const StateBundleCliVersionSchema = Schema.Struct({
	manifest: ManifestCliVersionSchema,
});

export function recordedCliVersion(
	raw: string,
	schema: typeof ManifestCliVersionSchema | typeof StateBundleCliVersionSchema,
): string | undefined {
	const header = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(raw);
	if (Option.isNone(header)) return undefined;

	return "cliVersion" in header.value
		? header.value.cliVersion
		: header.value.manifest.cliVersion;
}

const ModuleRecordSchema = Schema.Struct({
	root: Schema.optional(Schema.String),
	definitionIds: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefault(Effect.succeed([])),
	),
});

export type ModuleRecord = typeof ModuleRecordSchema.Type;

const ConfigSnapshotSchema = Schema.Record(Schema.String, Schema.Unknown);

const InstallTargetSchema = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("project") }),
	Schema.Struct({
		kind: Schema.Literal("module"),
		moduleId: ModuleIdSchema,
	}),
]);

export type InstallTarget = typeof InstallTargetSchema.Type;

const InstallRecordSchema = Schema.Struct({
	definitionId: Schema.String,
	targets: Schema.Array(InstallTargetSchema),
});

export type InstallRecord = typeof InstallRecordSchema.Type;

const LockfileArtifactKindSchema = Schema.Literals(["file", "surface"]);
export type LockfileArtifactKind = typeof LockfileArtifactKindSchema.Type;

const SurfaceMergeKindSchema = Schema.Literals(["json", "lines", "env"]);
export type SurfaceMergeKind = typeof SurfaceMergeKindSchema.Type;

const FileMergeKindSchema = Schema.Literal("yaml");
export type FileMergeKind = typeof FileMergeKindSchema.Type;

const TextMergeKindSchema = Schema.Literal("text");
export type TextMergeKind = typeof TextMergeKindSchema.Type;

const ArtifactMergeKindSchema = Schema.Union([
	SurfaceMergeKindSchema,
	FileMergeKindSchema,
	TextMergeKindSchema,
	Schema.Literal("opaque"),
]);

const baseFields = {
	cells: Schema.optional(
		Schema.Record(Schema.String, Schema.Array(Schema.String)),
	),
	mergeKind: ArtifactMergeKindSchema,
	origin: Schema.optional(Schema.Literal("adopted")),
};

const ArtifactBaseSchema = Schema.Struct({
	hash: Schema.String,
	...baseFields,
});

export type ArtifactBase = typeof ArtifactBaseSchema.Type;

const artifactFields = {
	detached: Schema.optional(Schema.Literal(true)),
	definitionIds: Schema.Array(Schema.String),
	generated: Schema.optional(Schema.Literal(true)),
	hash: Schema.String,
	owner: Schema.optional(Schema.Literal("user")),
	update: Schema.optional(Schema.Literal("starter")),
};

const LockfileArtifactSchema = Schema.Struct({
	...artifactFields,
	base: Schema.optional(ArtifactBaseSchema),
	kind: LockfileArtifactKindSchema,
	path: Schema.String,
});

export type LockfileArtifact = typeof LockfileArtifactSchema.Type;

export function artifactDescriptorValid(artifact: LockfileArtifact): boolean {
	if (artifact.detached)
		return (
			artifact.kind === "file" &&
			artifact.owner === "user" &&
			artifact.definitionIds.length === 1 &&
			artifact.base === undefined
		);

	if (artifact.base === undefined) return true;
	if (artifact.base.mergeKind === "text")
		return artifact.base.origin === undefined;

	return artifact.kind === "surface"
		? artifact.base.mergeKind !== "yaml"
		: artifact.base.mergeKind === "opaque" ||
				artifact.base.mergeKind === "yaml";
}

export function fittedArtifact(artifact: LockfileArtifact): LockfileArtifact {
	return artifact.base === undefined || artifactDescriptorValid(artifact)
		? artifact
		: { ...artifact, base: { ...artifact.base, mergeKind: "opaque" } };
}

export function artifactMatchesId(
	id: string,
	artifact: LockfileArtifact,
): boolean {
	const parts = artifactIdParts(id);
	return (
		parts !== undefined &&
		parts.kind === artifact.kind &&
		(parts.kind === "surface" || parts.rest === artifact.path)
	);
}

const LockfileModelSchema = Schema.toType(
	Schema.Struct({
		adoptionHash: Schema.optional(Schema.String),
		artifacts: Schema.Record(Schema.String, LockfileArtifactSchema).check(
			Schema.makeFilter(
				(artifacts) =>
					Object.entries(artifacts).every(([id, artifact]) =>
						artifactMatchesId(id, artifact),
					),
				{
					expected: "artifact ids that name each artifact's kind and file path",
				},
			),
			Schema.makeFilter(
				(artifacts) => Object.values(artifacts).every(artifactDescriptorValid),
				{ expected: "a merge kind that fits each artifact's kind" },
			),
		),
	}).check(
		Schema.makeFilter(
			({ adoptionHash, artifacts }) =>
				adoptionHash === undefined ||
				!Object.values(artifacts).some((file) => file.detached),
			{ expected: "an adopted lockfile without detached files" },
		),
	),
);

export type Lockfile = typeof LockfileModelSchema.Type;

function migratedArtifactId(
	id: string,
	artifact: LockfileArtifact,
): string | undefined {
	const parts = artifactIdParts(id);
	if (parts === undefined) return undefined;

	const migrated =
		parts.kind === "file"
			? artifactId(parts.target, "file", artifact.path)
			: id;

	return artifactIdParts(migrated) === undefined ? undefined : migrated;
}

const LockfileV1Schema = Schema.Struct({
	schemaVersion: Schema.Literal(1),
	artifacts: Schema.Record(Schema.String, LockfileArtifactSchema)
		.check(
			Schema.makeFilter(
				(artifacts) => {
					const ids = Object.entries(artifacts).map(([id, artifact]) =>
						migratedArtifactId(id, artifact),
					);

					return (
						ids.every((id) => id !== undefined) &&
						new Set(ids).size === ids.length
					);
				},
				{
					expected:
						"artifact ids such as project:file:<path>, one per file path",
				},
			),
		)
		.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
});

const StoredArtifactSchema = Schema.Struct({
	...artifactFields,
	base: Schema.optional(
		Schema.Struct({ hash: Schema.optional(Schema.String), ...baseFields }),
	),
	path: Schema.optional(Schema.String),
});

type StoredArtifact = typeof StoredArtifactSchema.Type;

function storedArtifactFits(id: string, artifact: StoredArtifact): boolean {
	const parts = artifactIdParts(id);
	if (parts === undefined) return false;

	return parts.kind === "surface"
		? artifact.path !== undefined
		: artifact.path === undefined || artifact.path === parts.rest;
}

const storedLockFields = {
	artifacts: Schema.Record(Schema.String, StoredArtifactSchema)
		.check(
			Schema.makeFilter(
				(artifacts) =>
					Object.entries(artifacts).every(([id, artifact]) =>
						storedArtifactFits(id, artifact),
					),
				{
					expected:
						"artifact ids such as project:file:<path>, with a path on every surface",
				},
			),
		)
		.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
};

const LockfileV2Schema = Schema.Struct({
	schemaVersion: Schema.Literal(STATE_SCHEMA_VERSION),
	...storedLockFields,
});

const DetachedLockfileSchema = Schema.Struct({
	schemaVersion: Schema.Literal(DETACHED_VERSION),
	adoptionHash: Schema.optionalKey(Schema.Never),
	...storedLockFields,
});

const PackageKeysLockfileSchema = Schema.Struct({
	schemaVersion: Schema.Literal(PACKAGE_KEYS_VERSION),
	adoptionHash: Schema.optionalKey(Schema.Never),
	...storedLockFields,
});

const AdoptedLockfileSchema = Schema.Struct({
	schemaVersion: Schema.Literal(ADOPTED_VERSION),
	adoptionHash: Schema.String,
	...storedLockFields,
});

type StoredLockfile =
	| typeof LockfileV2Schema.Type
	| typeof AdoptedLockfileSchema.Type
	| typeof DetachedLockfileSchema.Type
	| typeof PackageKeysLockfileSchema.Type;

function baseFieldsOf({
	mergeKind,
	origin,
	cells,
}: Omit<ArtifactBase, "hash">) {
	return {
		mergeKind,
		...(origin === undefined ? {} : { origin }),
		...(cells === undefined ? {} : { cells }),
	};
}

function storedArtifact(
	id: string,
	artifact: LockfileArtifact,
): StoredArtifact {
	const { base, kind, path, ...fields } = artifact;
	const parts = artifactIdParts(id);
	if (parts === undefined || parts.kind !== kind)
		throw new Error(`Invalid Artifact Id: ${id}`);

	if (kind === "file" && parts.rest !== path)
		throw new Error(`Artifact Path Mismatch: ${id} holds ${path}`);

	return {
		...fields,
		...(base === undefined
			? {}
			: {
					base: {
						...(base.hash === artifact.hash ? {} : { hash: base.hash }),
						...baseFieldsOf(base),
					},
				}),
		...(kind === "surface" ? { path } : {}),
	};
}

function modelArtifact(id: string, artifact: StoredArtifact): LockfileArtifact {
	const { base, path, ...fields } = artifact;
	const parts = artifactIdParts(id);
	if (parts === undefined) throw new Error(`Invalid Artifact Id: ${id}`);

	return {
		...fields,
		...(base === undefined
			? {}
			: {
					base: {
						hash: base.hash ?? artifact.hash,
						...baseFieldsOf(base),
					},
				}),
		kind: parts.kind,
		path: path ?? parts.rest,
	};
}

function byId<T>(
	[left]: readonly [string, T],
	[right]: readonly [string, T],
): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

export function encodeLockfile(lockfile: Lockfile): StoredLockfile {
	const packageKeys = Object.values(lockfile.artifacts).some(
		(file) => file.base?.cells !== undefined,
	);

	const detached = Object.values(lockfile.artifacts).some(
		(file) => file.detached,
	);

	if (detached && lockfile.adoptionHash !== undefined)
		throw new Error(
			"Invalid Lockfile: adopted workspaces cannot have detached files",
		);

	return {
		...(lockfile.adoptionHash === undefined
			? {
					schemaVersion: packageKeys
						? PACKAGE_KEYS_VERSION
						: detached
							? DETACHED_VERSION
							: STATE_SCHEMA_VERSION,
				}
			: {
					schemaVersion: ADOPTED_VERSION,
					adoptionHash: lockfile.adoptionHash,
				}),
		artifacts: Object.fromEntries(
			Object.entries(lockfile.artifacts)
				.sort(byId)
				.map(([id, artifact]) => [id, storedArtifact(id, artifact)]),
		),
	};
}

function migrateLockfileV1(lockfile: typeof LockfileV1Schema.Type): Lockfile {
	return {
		artifacts: Object.fromEntries(
			Object.entries(lockfile.artifacts).flatMap(([id, artifact]) => {
				const parts = artifactIdParts(id);
				const migrated = migratedArtifactId(id, artifact);
				return parts === undefined || migrated === undefined
					? []
					: [[migrated, fittedArtifact({ ...artifact, kind: parts.kind })]];
			}),
		),
	};
}

function lockfileFromStored(lockfile: StoredLockfile): Lockfile {
	return {
		...("adoptionHash" in lockfile
			? { adoptionHash: lockfile.adoptionHash }
			: {}),
		artifacts: Object.fromEntries(
			Object.entries(lockfile.artifacts).map(([id, artifact]) => [
				id,
				modelArtifact(id, artifact),
			]),
		),
	};
}

export const LockfileSchema = Schema.Union([
	LockfileV1Schema,
	LockfileV2Schema,
	AdoptedLockfileSchema,
	DetachedLockfileSchema,
	PackageKeysLockfileSchema,
])
	.check(
		Schema.makeFilter(
			({ schemaVersion, artifacts }) => {
				const files = Object.values(artifacts);
				if (files.some((file) => file.base?.cells !== undefined))
					return schemaVersion === PACKAGE_KEYS_VERSION;

				return (
					schemaVersion !== PACKAGE_KEYS_VERSION &&
					(schemaVersion === DETACHED_VERSION) ===
						files.some((file) => file.detached)
				);
			},
			{
				expected:
					"version 6 for package key ownership or version 5 for detached files without key ownership",
			},
		),
	)
	.pipe(
		Schema.decodeTo(
			LockfileModelSchema,
			SchemaTransformation.transform<
				Lockfile,
				typeof LockfileV1Schema.Type | StoredLockfile
			>({
				decode: (stored) =>
					stored.schemaVersion === 1
						? migrateLockfileV1(stored)
						: lockfileFromStored(stored),
				encode: encodeLockfile,
			}),
		),
	);

export const runConfigKeys = ["path", "installDeps", "gitInit"] as const;

const RUN_CONFIG_KEYS = new Set<string>(runConfigKeys);

const environmentTables = {
	packageManager: packageManagers,
	runtime: runtimes,
} satisfies Readonly<
	Record<string, Readonly<Record<string, { readonly displayName: string }>>>
>;

function environmentTable(key: string) {
	return Object.entries(environmentTables).find(
		([tableKey]) => tableKey === key,
	)?.[1];
}

function storedConfigValue(key: string, value: unknown): unknown {
	const table = environmentTable(key);
	if (table === undefined) return value;

	return (
		Object.entries(table).find(
			([, entry]) => entry.displayName === value,
		)?.[0] ?? value
	);
}

function modelConfigValue(key: string, value: unknown): unknown {
	const table = environmentTable(key);
	if (table === undefined) return value;

	return (
		Object.entries(table).find(([id]) => id === value)?.[1].displayName ?? value
	);
}

function settledConfig(
	config: Readonly<Record<string, unknown>>,
	value: (key: string, value: unknown) => unknown,
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(config)
			.filter(([key]) => !RUN_CONFIG_KEYS.has(key))
			.map(([key, entry]) => [key, value(key, entry)]),
	);
}

export const MappingSchema = Schema.Struct({
	path: Schema.String,
	framework: Schema.Literals(["nextjs", "hono"]),
});

const AdoptionSchema = Schema.Struct({
	name: Schema.NullOr(Schema.String),
	modules: Schema.NonEmptyArray(
		Schema.Struct({ ...MappingSchema.fields, id: Schema.String }),
	),
});

export type Adoption = typeof AdoptionSchema.Type;

const manifestFields = {
	imports: Schema.optional(
		Schema.Array(ImportRecordSchema).check(
			Schema.makeFilter(
				(records) =>
					new Set(records.map((record) => record.name)).size === records.length,
				{ expected: "a single import per addon name" },
			),
		),
	),
	adoption: Schema.optional(AdoptionSchema),
	cliVersion: Schema.optional(Schema.String),
	config: ConfigSnapshotSchema.pipe(
		Schema.withDecodingDefault(Effect.succeed({})),
	),
	modules: Schema.Record(ModuleIdSchema, ModuleRecordSchema),
	installs: Schema.Array(InstallRecordSchema).pipe(
		Schema.withDecodingDefault(Effect.succeed([])),
	),
};

const ManifestModelSchema = Schema.toType(
	Schema.Struct({
		...manifestFields,
		registries: Schema.optional(Schema.Array(Schema.String)),
	}),
);

export type Manifest = Omit<typeof ManifestModelSchema.Type, "registries">;

const ManifestFileSchema = Schema.Struct({
	...manifestFields,
	schemaVersion: StateSchemaVersion,
	registries: Schema.optional(Schema.Array(Schema.String)),
}).check(
	Schema.makeFilter(
		({ schemaVersion, adoption }) =>
			(schemaVersion === ADOPTED_VERSION) === (adoption !== undefined),
		{
			message:
				"Version 3 requires an adoption mapping. Earlier versions can't contain one.",
		},
	),
	Schema.makeFilter(
		({ schemaVersion, imports }) =>
			(schemaVersion === IMPORT_VERSION) === (imports !== undefined),
		{ message: "Only version 4 records imported addons." },
	),
);

export function encodeManifest(
	manifest: Manifest,
): typeof ManifestFileSchema.Type {
	return {
		schemaVersion:
			manifest.imports !== undefined
				? IMPORT_VERSION
				: manifest.adoption === undefined
					? STATE_SCHEMA_VERSION
					: ADOPTED_VERSION,
		...(manifest.imports === undefined ? {} : { imports: manifest.imports }),
		...(manifest.adoption === undefined ? {} : { adoption: manifest.adoption }),
		...(manifest.cliVersion === undefined
			? {}
			: { cliVersion: manifest.cliVersion }),
		config: settledConfig(manifest.config, storedConfigValue),
		installs: manifest.installs,
		modules: manifest.modules,
	};
}

export const ManifestSchema = ManifestFileSchema.pipe(
	Schema.decodeTo(
		ManifestModelSchema,
		SchemaTransformation.transform({
			decode: ({ schemaVersion: _schemaVersion, config, ...fields }) => ({
				...fields,
				config: settledConfig(config, modelConfigValue),
			}),
			encode: ({ registries: _registries, ...manifest }) =>
				encodeManifest(manifest),
		}),
	),
);

const PublicationSchema = Schema.Struct({
	imported: Schema.optional(
		Schema.Struct({
			before: Schema.optional(
				Schema.Struct({
					manifest: Schema.String,
					lockfile: Schema.String,
				}),
			),
			previous: Schema.NullOr(Schema.String),
			next: Schema.NullOr(Schema.String),
		}),
	),
	staging: Schema.String,
	moves: Schema.Array(
		Schema.Struct({
			from: Schema.String,
			to: Schema.String,
			moduleId: Schema.optional(Schema.String),
		}),
	),
	removals: Schema.Array(
		Schema.Struct({
			path: Schema.String,
			hash: Schema.optional(Schema.String),
		}),
	),
	writes: Schema.Array(
		Schema.Struct({
			path: Schema.String,
			staged: Schema.String,
			before: Schema.optional(Schema.String),
			after: Schema.String,
		}),
	),
	bases: Schema.Array(
		Schema.Struct({ hash: Schema.String, staged: Schema.String }),
	),
	manifest: Schema.String,
	manifestHash: Schema.String,
	lockfile: Schema.String,
	lockfileHash: Schema.String,
	declined: Schema.optional(Schema.String),
	followUp: Schema.optional(Schema.String),
	report: Schema.Struct({
		released: Schema.Array(
			Schema.Struct({
				paths: Schema.Array(Schema.String),
				heldBy: Schema.Array(Schema.String),
			}),
		),
		retained: Schema.Array(Schema.String),
		dropped: Schema.Array(
			Schema.Struct({ path: Schema.String, lines: Schema.String }),
		),
		mergedByLine: Schema.Array(Schema.String).pipe(
			Schema.withDecodingDefault(Effect.succeed([])),
		),
		declined: Schema.Array(
			Schema.Struct({
				path: Schema.String,
				diff: Schema.String,
				added: Schema.Number,
				removed: Schema.Number,
				diffPath: Schema.optional(Schema.String),
			}),
		),
	}),
});

export type Publication = typeof PublicationSchema.Type;

export interface StateBundle {
	readonly command?: ReadonlyArray<string>;
	readonly lockfile: Lockfile;
	readonly manifest: Manifest;
	readonly publication?: Publication;
	readonly target?: string;
}

const StateBundleSchema = Schema.Struct({
	command: Schema.optional(Schema.Array(Schema.String)),
	lockfile: LockfileSchema,
	manifest: ManifestSchema,
	publication: Schema.optional(PublicationSchema),
	target: Schema.optional(Schema.String),
});

export function encodeStateBundle(bundle: StateBundle) {
	return {
		...bundle,
		lockfile: encodeLockfile(bundle.lockfile),
		manifest: encodeManifest(bundle.manifest),
	};
}

export function defaultManifest(): Manifest {
	return { config: {}, installs: [], modules: {} };
}

export function defaultLockfile(): Lockfile {
	return { artifacts: {} };
}

function decodeStateFile<
	V extends Schema.Constraint,
	S extends Schema.Constraint,
>(
	raw: string,
	path: string,
	versionSchema: V,
	schema: S,
	labels: {
		readonly parse: string;
		readonly invalid: string;
		readonly versionAt: (issuePath: ReadonlyArray<PropertyKey>) => boolean;
	},
) {
	const handlers = {
		onParseError: (detail: string, cause: unknown) =>
			new ForgeError({
				path,
				message: `${labels.parse}: ${detail}`,
				cause,
			}),
		onValidationError: (
			issues: ReadonlyArray<string>,
			cause: unknown,
			structuredIssues: ReadonlyArray<FormattedSchemaIssue>,
		) =>
			structuredIssues.some((issue) => labels.versionAt(issue.path))
				? new UnknownStateVersion({ filePath: path, cause })
				: new ForgeError({
						path,
						message: `${labels.invalid}\n${issues.map((issue) => `  ${issue}`).join("\n")}`,
						cause,
					}),
	};

	return parseJsonString(raw, handlers.onParseError).pipe(
		Effect.tap((parsed) =>
			decodeJsonValue(parsed, versionSchema, handlers.onValidationError),
		),
		Effect.flatMap((parsed) =>
			decodeJsonValue(parsed, schema, handlers.onValidationError),
		),
	);
}

const versionAtRoot = (issuePath: ReadonlyArray<PropertyKey>) =>
	issuePath[0] === "schemaVersion";

export function decodeManifest(raw: string, path: string) {
	return decodeStateFile(raw, path, StateFileVersionSchema, ManifestSchema, {
		parse: "Manifest Parse Failed",
		invalid: "Invalid Manifest",
		versionAt: versionAtRoot,
	});
}

export function decodeLockfile(raw: string, path: string) {
	return decodeStateFile(raw, path, LockfileVersionSchema, LockfileSchema, {
		parse: "Lockfile Parse Failed",
		invalid: "Invalid Lockfile",
		versionAt: versionAtRoot,
	});
}

export function decodeStateBundle(raw: string, path: string) {
	return decodeStateFile(
		raw,
		path,
		StateBundleVersionSchema,
		StateBundleSchema,
		{
			parse: "State Bundle Parse Failed",
			invalid: "Invalid State Bundle",
			versionAt: (issuePath) =>
				(issuePath[0] === "manifest" || issuePath[0] === "lockfile") &&
				issuePath[1] === "schemaVersion",
		},
	);
}
