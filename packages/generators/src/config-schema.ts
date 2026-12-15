import { isBuiltin } from "node:module";
import { posix, win32 } from "node:path";
import { packageManagers, runConfigKeys } from "@ryuugg/core";
import { JsonSchema, Schema, Struct } from "effect";
import {
	authenticationProviders,
	authMethods,
	authPlugins,
	catalogs,
	databaseProviders,
	databases,
	desktopFrameworks,
	emailProviders,
	linters,
	mobileFrameworks,
	nativeStyleFrameworks,
	optionalAddons,
	orms,
	type Platform,
	platforms,
	projectRuntimes,
	rpcProviders,
	styleFrameworks,
	uiLibraries,
	webFrameworks,
} from "./config";
import { backends } from "./registry/first-party";
import { webAppNameSchema, webAppsSchema } from "./web-apps";

export interface ChoiceTable<Id extends string> {
	readonly ids: ReadonlyArray<Id>;
	available(id: Id): boolean;
	label(id: Id): string;
	normalize(value: unknown): Id | undefined;
}

export interface ConfigFlag {
	readonly name: string;
	readonly platform?: Platform;
	readonly multiple?: true;
	readonly negated?: true;
	readonly help?: string;
}

export type NoneRule = "never" | "word" | "empty";

export interface ConfigField<
	S extends Schema.Top = Schema.Top,
	N extends NoneRule = NoneRule,
> {
	readonly schema: S;
	readonly description: string;
	readonly none: N;
	readonly flag?: ConfigFlag;
	readonly choices?: ChoiceTable<string>;
}

interface FieldDoc<N extends NoneRule> {
	readonly description: string;
	readonly none?: N;
	readonly flag?: ConfigFlag;
	readonly choices?: ChoiceTable<string>;
}

function field<S extends Schema.Top, const N extends NoneRule = "never">(
	schema: S,
	doc: FieldDoc<N>,
): ConfigField<S, N>;

function field<S extends Schema.Top>(
	schema: S,
	doc: FieldDoc<NoneRule>,
): ConfigField<S> {
	return { ...doc, schema, none: doc.none ?? "never" };
}

function choiceSchema<const Id extends string>(table: ChoiceTable<Id>) {
	const offered = table.ids.filter((id) => table.available(id));
	return Schema.Literals(table.ids).check(
		Schema.makeFilter(
			(id: Id) =>
				table.available(id)
					? undefined
					: `We don't support ${table.label(id)} yet.`,
			{ toJsonSchema: () => ({ enum: offered }) },
		),
	);
}

function choice<
	const Id extends string,
	const N extends "never" | "word" = "never",
>(table: ChoiceTable<Id>, doc: FieldDoc<N>) {
	return field(choiceSchema(table), { ...doc, choices: table });
}

function choiceList<const Id extends string>(
	table: ChoiceTable<Id>,
	doc: FieldDoc<"empty">,
) {
	return field(Schema.Array(choiceSchema(table)), { ...doc, choices: table });
}

function nonEmptyChoiceList<const Id extends string>(
	table: ChoiceTable<Id>,
	doc: FieldDoc<"never">,
) {
	return field(
		Schema.Array(choiceSchema(table)).check(
			Schema.isMinLength(1, { message: "Pick at least one." }),
		),
		{ ...doc, choices: table },
	);
}

function foldedChoices<
	const T extends Readonly<Record<string, { readonly displayName: string }>>,
>(values: T) {
	type Id = T[keyof T]["displayName"];

	const fold = (value: string) => value.normalize("NFKC").toLowerCase();
	const entries: ReadonlyArray<readonly [string, Id]> = Object.entries(
		values,
	).map(([key, { displayName }]): readonly [string, Id] => [key, displayName]);

	const byValue = new Map<string, Id>();
	for (const [key, displayName] of entries) {
		byValue.set(fold(key), displayName);
		byValue.set(fold(displayName), displayName);
	}

	return {
		ids: entries.map(([, displayName]) => displayName),
		available: (_id: Id) => true,
		label: (id: Id): string => id,
		normalize: (value: unknown) =>
			typeof value === "string" ? byValue.get(fold(value)) : undefined,
	};
}

export const packageManagerChoices = foldedChoices(packageManagers);

const nameLimit = 214;
export function projectNameIssue(name: string): string | undefined {
	if (name.trim() === "") return "Give your project a name.";

	if ([...name].length > nameLimit)
		return `Your project name can be at most ${nameLimit} characters long.`;
}

const slugPattern = /^[a-z0-9][a-z0-9._-]*$/;

const blockedPackageNames = new Set(["node_modules", "favicon.ico"]);
export function packageNameIssue(slug: string): string | undefined {
	if (slug === "") return "Your slug can't be empty.";

	if (slug.length > nameLimit)
		return `Your slug can be at most ${nameLimit} characters long.`;

	if (!slugPattern.test(slug))
		return `${JSON.stringify(slug)} isn't a valid npm package name. Use lowercase letters, numbers, hyphens, dots and underscores, and start with a letter or a number.`;

	if (blockedPackageNames.has(slug) || isBuiltin(slug))
		return `${JSON.stringify(slug)} is reserved by npm or Node.js, so pick another slug.`;
}

export function projectPathIssue(path: string): string | undefined {
	if (path.trim() === "") return "Give your project a path.";

	if (path.startsWith("-"))
		return `${JSON.stringify(path)} starts with a hyphen, which a shell reads as an option, so pick another path.`;

	if (posix.isAbsolute(path) || win32.isAbsolute(path))
		return `${JSON.stringify(path)} is an absolute path, so pick one inside the working directory, like my-app.`;

	if (win32.parse(path).root !== "")
		return `${JSON.stringify(path)} names a drive, so pick a path inside the working directory, like my-app.`;

	if (climbsOut(path.split("/")) || climbsOut(path.split(/[\\/]/)))
		return `${JSON.stringify(path)} leaves the working directory, so pick a path inside it.`;
}

function climbsOut(segments: ReadonlyArray<string>): boolean {
	let depth = 0;
	for (const segment of segments) {
		if (segment === "" || segment === ".") continue;
		depth += segment === ".." ? -1 : 1;
		if (depth < 0) return true;
	}

	return false;
}

const noJsonSchemaForm = { toJsonSchema: () => [{}, true] as const };

const projectName = Schema.String.check(
	Schema.makeFilter(projectNameIssue, {
		toJsonSchema: () => ({ maxLength: nameLimit }),
	}),
);

const projectSlug = Schema.String.check(
	Schema.isMinLength(1, { message: "Your slug can't be empty." }),
	Schema.isMaxLength(nameLimit, {
		message: `Your slug can be at most ${nameLimit} characters long.`,
	}),
	Schema.makeFilter(packageNameIssue, {
		toJsonSchema: () => ({ pattern: slugPattern.source }),
	}),
);

const projectPath = Schema.String.check(
	Schema.makeFilter(projectPathIssue, noJsonSchemaForm),
);

export const createFields = {
	name: field(projectName, {
		description: `Project name, any text up to ${nameLimit} characters.`,
		flag: { name: "name", help: "A name for the project." },
	}),
	slug: field(projectSlug, {
		description:
			"Package scope for the project, a valid unscoped npm package name. Made from the name when you leave it out.",
	}),
	path: field(projectPath, {
		description:
			"Directory for the project, relative and inside the working directory. ./ and the slug when you leave it out.",
		flag: { name: "path", help: "Where you want the project to be created." },
	}),
	runtime: choice(projectRuntimes, {
		description: "JavaScript runtime.",
		flag: { name: "runtime" },
	}),
	packageManager: choice(packageManagerChoices, {
		description: "Package manager.",
		flag: { name: "package-manager" },
	}),
	catalogs: choice(catalogs, {
		description:
			"How pnpm Catalogs share dependency versions. Scoped keeps one catalog per group, and none writes versions inline. Requires pnpm.",
		flag: { name: "catalogs" },
	}),
	linter: choice(linters, {
		description: "Linter and formatter.",
		none: "word",
		flag: { name: "linter" },
	}),
	platforms: nonEmptyChoiceList(platforms, {
		description:
			"Platforms to support. Must include the platform of every framework you set.",
	}),
	web: choice(webFrameworks, {
		description: "Primary web framework.",
		flag: {
			name: "web",
			multiple: true,
			help: "Repeat per app: framework, name=framework, or name=framework+client.",
		},
	}),
	webName: field(webAppNameSchema, {
		description: "Primary web app name.",
		flag: {
			name: "web-name",
			help: "Name the primary web app. Defaults to web.",
		},
	}),
	webApps: field(webAppsSchema, {
		description:
			"Secondary web apps, each an object with a name no other web app uses, a framework, and an optional client boolean and port number.",
		none: "empty",
	}),
	desktop: choice(desktopFrameworks, {
		description: "Desktop framework, for when the desktop platform arrives.",
		flag: { name: "desktop", platform: "desktop" },
	}),
	mobile: choice(mobileFrameworks, {
		description: "Mobile framework.",
		flag: { name: "mobile", platform: "mobile" },
	}),
	backend: choice(backends, {
		description: "Backend framework, or the same app as the web framework.",
		none: "word",
		flag: { name: "backend" },
	}),
	rpc: choice(rpcProviders, {
		description: "RPC provider.",
		none: "word",
		flag: { name: "rpc" },
	}),
	database: choice(databases, {
		description: "Database.",
		none: "word",
		flag: { name: "database" },
	}),
	orm: choice(orms, {
		description: "ORM.",
		none: "word",
		flag: { name: "orm" },
	}),
	databaseProvider: choice(databaseProviders, {
		description: "Hosting provider for the database.",
		none: "word",
		flag: { name: "database-provider" },
	}),
	authentication: choice(authenticationProviders, {
		description: "Authentication provider.",
		none: "word",
		flag: { name: "auth" },
	}),
	authMethods: nonEmptyChoiceList(authMethods, {
		description: "Sign in methods. Requires Better Auth.",
	}),
	authPlugins: choiceList(authPlugins, {
		description: "Better Auth plugins. Requires Better Auth.",
		none: "empty",
	}),
	style: choice(styleFrameworks, {
		description: "Web styling framework.",
		none: "word",
		flag: { name: "style" },
	}),
	nativeStyleFramework: choice(nativeStyleFrameworks, {
		description: "Mobile styling framework.",
		none: "word",
		flag: { name: "native-style", platform: "mobile" },
	}),
	uiLibrary: choice(uiLibraries, {
		description: "Primitive library for the shared UI components.",
	}),
	addons: choiceList(optionalAddons, {
		description: "Optional addons.",
		flag: {
			name: "addon",
			multiple: true,
			help: "Include an optional addon. Repeat for each addon.",
		},
		none: "empty",
	}),
	emailProvider: choice(emailProviders, {
		description: "Email provider.",
		none: "word",
		flag: { name: "email" },
	}),
	installDeps: field(Schema.Boolean, {
		description: "Whether to install dependencies.",
		flag: {
			name: "no-install",
			negated: true,
			help: "Do not install dependencies.",
		},
	}),
	gitInit: field(Schema.Union([Schema.Boolean, Schema.String]), {
		description:
			"Whether to initialize Git, or the message for its first commit.",
		flag: {
			name: "no-git",
			negated: true,
			help: "Do not initialize a Git repository.",
		},
	}),
};

export type CreateFields = typeof createFields;
export type CreateKey = keyof CreateFields;
export type AnyConfigField = CreateFields[CreateKey];

interface OptionalOf extends Struct.Lambda {
	(field: ConfigField): Schema.optionalKey<Schema.Top>;
	readonly "~lambda.out": this["~lambda.in"] extends ConfigField<infer S>
		? Schema.optionalKey<S>
		: never;
}

const optionalOf = Struct.lambda<OptionalOf>((field) =>
	Schema.optionalKey(field.schema),
);

interface InputOf extends Struct.Lambda {
	(field: ConfigField): Schema.optionalKey<Schema.Top>;
	readonly "~lambda.out": this["~lambda.in"] extends ConfigField<
		infer S,
		"word"
	>
		? Schema.optionalKey<Schema.Union<readonly [S, Schema.Literal<"none">]>>
		: this["~lambda.in"] extends ConfigField<infer S>
			? Schema.optionalKey<S>
			: never;
}

const inputOf = Struct.lambda<InputOf>((field) => {
	const described = Schema.annotateEncoded({ description: field.description });
	return Schema.optionalKey(
		field.none === "word"
			? Schema.Union([field.schema, Schema.Literal("none")]).pipe(described)
			: field.schema.pipe(described),
	);
});

export const runKeys = runConfigKeys;

export const createConfigSchema = Schema.Struct(
	Struct.map(createFields, optionalOf),
);

export const forgeConfigSchema = Schema.Struct(
	Struct.map(Struct.omit(createFields, runKeys), optionalOf),
);

export const createInputSchema = Schema.Struct(
	Struct.map(createFields, inputOf),
);

export type CreateConfig = typeof createConfigSchema.Type;
export type ForgeConfig = typeof forgeConfigSchema.Type;
export type CreateInput = typeof createInputSchema.Type;

export const createKeys: ReadonlyArray<CreateKey> = Struct.keys(createFields);
export function isCreateKey(key: string): key is CreateKey {
	return createKeys.some((candidate) => candidate === key);
}

export function configField(key: CreateKey): ConfigField {
	return createFields[key];
}

export function noneInput(): Readonly<Record<string, "none" | readonly []>> {
	return Object.fromEntries(
		createKeys.flatMap((key) => {
			const { none } = configField(key);
			if (none === "never") return [];
			return [[key, none === "word" ? "none" : []]];
		}),
	);
}

export function createConfigJsonSchema(): JsonSchema.JsonSchema {
	const document = Schema.toJsonSchemaDocument(createInputSchema, {
		onExcessProperty: "error",
	});

	const { properties } = document.schema;
	return {
		$schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
		...document.schema,
		properties: {
			$schema: {
				type: "string",
				description: "The JSON Schema this file follows, for your editor.",
			},
			...(typeof properties === "object" && properties !== null
				? properties
				: {}),
		},
		...(Object.keys(document.definitions).length === 0
			? {}
			: { $defs: document.definitions }),
	};
}
