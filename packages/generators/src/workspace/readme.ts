import {
	type DerivedTextFileContribution,
	derivedTextFile,
	type FrameworkDefinition,
	GeneratorError,
	type PackageManagerId,
	type PlannedProject,
	type PlannedProjectModule,
} from "@ryuugg/core";
import { Effect, Schema } from "effect";
import type { ForgeConfig } from "../config";
import { resolveDatabaseProvider } from "../data/providers";
import { standaloneApiOrigin, standaloneBackendKey } from "../origins";
import { pmRun, pmRunIn, resolvePackageManager } from "../pm";
import { webAppInstances } from "../web-apps";

const listAnd = new Intl.ListFormat("en", { type: "conjunction" });

export type FirstCommandKind = "install" | "database" | "dev";

export interface FirstCommand {
	readonly command: string;
	readonly kind: FirstCommandKind;
}

type FirstCommandConfig = Pick<
	ForgeConfig,
	"database" | "databaseProvider" | "orm" | "packageManager" | "slug"
>;

function firstCommandPurpose(kind: FirstCommandKind, config: ForgeConfig) {
	switch (kind) {
		case "install":
			return "installs the dependencies.";

		case "database": {
			const urls = resolveDatabaseProvider(config).envVars.filter(
				(variable) => variable.format === "url",
			);

			if (urls.length === 0)
				return "creates the tables in the project's local SQLite database.";

			const names = listAnd.format(urls.map(({ name }) => `\`${name}\``));
			return urls.length === 1
				? `pushes the schema in \`packages/db\` to the database ${names} in \`.env\` points at, so set it to a running database first.`
				: `pushes the schema in \`packages/db\` to the database ${names} in \`.env\` point at, so set them to a running database first.`;
		}

		case "dev":
			return "starts every app in development.";
	}
}

const otherScripts: ReadonlyArray<{
	readonly script: string;
	readonly purpose: string;
}> = [
	{ script: "typecheck", purpose: "checks types across the workspace." },
	{ script: "check", purpose: "runs the lint and format checks." },
	{ script: "check:fix", purpose: "fixes what the linter and formatter can." },
	{
		script: "check:ws",
		purpose: "checks that the workspace packages agree with each other.",
	},
	{ script: "test", purpose: "runs the tests." },
	{ script: "build", purpose: "builds every app and package." },
];

function pushesToDatabase(config: FirstCommandConfig) {
	if (config.orm === undefined) return false;

	return (
		config.orm !== "prisma" ||
		resolveDatabaseProvider(config).prisma.configTemplate !== "turso"
	);
}

export function firstCommands(
	config: FirstCommandConfig,
	options: { readonly dependenciesInstalled?: boolean } = {},
): ReadonlyArray<FirstCommand> {
	const pm = resolvePackageManager(config);

	const database: ReadonlyArray<FirstCommand> = !pushesToDatabase(config)
		? []
		: [
				{
					kind: "database",
					command: pmRunIn(
						pm,
						{ name: `@${config.slug ?? "my-app"}/db`, path: "packages/db" },
						"push",
					),
				},
			];

	const commands: ReadonlyArray<FirstCommand> = [
		{ kind: "install", command: `${pm} install` },
		...database,
		{ kind: "dev", command: pmRun(pm, "dev") },
	];

	return options.dependenciesInstalled === true
		? commands.filter((command) => command.kind !== "install")
		: commands;
}

export function readmeFile(
	config: ForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition>,
): DerivedTextFileContribution {
	return derivedTextFile(
		"README.md",
		(project) =>
			Effect.map(readPackages(project), (packages) =>
				renderReadme(config, frameworks, project, packages),
			),
		{ update: "starter" },
	);
}

const PackageJson = Schema.fromJsonString(
	Schema.Struct({
		name: Schema.optional(Schema.String),
		scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
	}),
);

type PackageJson = typeof PackageJson.Type;

function readPackageJson(project: PlannedProject, path: string) {
	const content = project.files.get(path);
	if (content === undefined) return Effect.succeed<PackageJson>({});

	return Schema.decodeUnknownEffect(PackageJson)(content).pipe(
		Effect.mapError(
			() =>
				new GeneratorError({
					generatorId: "root",
					reason: "definition-failed",
					detail: `Package Json Invalid: ${path}`,
				}),
		),
	);
}

interface ReadmePackages {
	readonly root: PackageJson;
	readonly modules: ReadonlyMap<string, PackageJson>;
}

function readPackages(project: PlannedProject) {
	return Effect.gen(function* () {
		const modules = new Map<string, PackageJson>();
		for (const module of project.modules)
			modules.set(
				module.root,
				yield* readPackageJson(project, `${module.root}/package.json`),
			);

		const root = yield* readPackageJson(project, "package.json");
		return { root, modules } satisfies ReadmePackages;
	});
}

function renderReadme(
	config: ForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition>,
	project: PlannedProject,
	packages: ReadmePackages,
): string {
	const pm = resolvePackageManager(config);

	const sections = [
		`# ${config.name ?? config.slug ?? "my-app"}`,
		appsSection(config, frameworks, project.modules),
		packagesSection(project.modules, packages.modules),
		environmentSection(project.files.get(".env.example")),
		firstCommandsSection(config),
		otherCommandsSection(pm, packages.root.scripts ?? {}),
		forgeSection(),
	];

	return `${sections.filter((section) => section !== undefined).join("\n\n")}\n`;
}

function byRoot(left: PlannedProjectModule, right: PlannedProjectModule) {
	return left.root < right.root ? -1 : left.root > right.root ? 1 : 0;
}

function appsSection(
	config: ForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition>,
	modules: ReadonlyArray<PlannedProjectModule>,
) {
	const apps = [...modules].sort(byRoot).flatMap((module) => {
		const { config: moduleConfig, key, root } = module;
		return moduleConfig.type === "app"
			? [{ framework: moduleConfig.framework, key, root }]
			: [];
	});

	if (apps.length === 0) return undefined;

	const urls = new Map(
		webAppInstances(config).map((instance) => [
			instance.key,
			`http://localhost:${instance.port}`,
		]),
	);

	const apiOrigin = standaloneApiOrigin(config);
	if (apiOrigin !== undefined) urls.set(standaloneBackendKey, apiOrigin);

	const lines = apps.map((app) => {
		const framework = frameworks.find(
			(definition) => definition.id === app.framework,
		)?.name;

		const url = app.key === undefined ? undefined : urls.get(app.key);
		const runs = framework === undefined ? "" : ` runs ${framework}`;
		const at = url === undefined ? "" : ` at ${url}`;
		return `- \`${app.root}\`${runs}${at}.`;
	});

	return ["## Apps", lines.join("\n")].join("\n\n");
}

function packagesSection(
	modules: ReadonlyArray<PlannedProjectModule>,
	packageJsons: ReadonlyMap<string, PackageJson>,
) {
	const packages = modules.filter((module) => module.config.type === "package");
	if (packages.length === 0) return undefined;

	const lines = [...packages].sort(byRoot).map((module) => {
		const name = packageJsons.get(module.root)?.name;
		return name === undefined
			? `- \`${module.root}\`.`
			: `- \`${module.root}\` holds \`${name}\`.`;
	});

	return ["## Packages", lines.join("\n")].join("\n\n");
}

interface EmptyVariable {
	readonly name: string;
	readonly note?: string;
	readonly use?: string;
}

const assignment =
	/^(?<name>[A-Za-z_][A-Za-z0-9_]*)=(?<value>""|''|)\s*(?:#\s*(?<note>.*))?$/;

const useDirective = /^#\s*@use\s+(?<command>.+)$/;
export function emptyVariables(
	envExample: string,
): ReadonlyArray<EmptyVariable> {
	const variables: EmptyVariable[] = [];

	let use: string | undefined;
	for (const line of envExample.split("\n")) {
		const directive = useDirective.exec(line.trim())?.groups?.command;
		if (directive !== undefined) {
			use = directive.trim();
			continue;
		}

		const match = assignment.exec(line.trim())?.groups;
		if (match?.name !== undefined) {
			const note = match.note?.trim();
			variables.push({
				name: match.name,
				...(note === undefined || note === "" ? {} : { note }),
				...(use === undefined ? {} : { use }),
			});
		}

		use = undefined;
	}

	return variables;
}

function environmentSection(envExample: string | undefined) {
	if (envExample === undefined) return undefined;

	const intro =
		"`.env` holds this machine's values and stays out of git. `.env.example` is its committed template.";

	const variables = emptyVariables(envExample);
	if (variables.length === 0) return ["## Environment", intro].join("\n\n");

	const lines = variables.map((variable) => {
		const hints = [
			...(variable.use === undefined
				? []
				: [`\`${variable.use}\` makes a new one`]),
			...(variable.note === undefined ? [] : [variable.note]),
		];

		return hints.length === 0
			? `- \`${variable.name}\``
			: `- \`${variable.name}\` (${hints.join("; ")})`;
	});

	return [
		"## Environment",
		`${intro} The template leaves these variables empty. Forge already wrote the ones it could generate into \`.env\`, so set the rest your setup needs there:`,
		lines.join("\n"),
	].join("\n\n");
}

function firstCommandsSection(config: ForgeConfig) {
	const lines = firstCommands(config).map(
		(entry, index) =>
			`${index + 1}. \`${entry.command}\` ${firstCommandPurpose(entry.kind, config)}`,
	);

	return [
		"## First commands",
		"Run these from the project root, in order:",
		lines.join("\n"),
	].join("\n\n");
}

function otherCommandsSection(
	pm: PackageManagerId,
	scripts: Readonly<Record<string, string>>,
) {
	const lines = otherScripts
		.filter(({ script }) => scripts[script] !== undefined)
		.map(({ script, purpose }) => `- \`${pmRun(pm, script)}\` ${purpose}`);

	if (lines.length === 0) return undefined;

	return ["## Other commands", lines.join("\n")].join("\n\n");
}

function forgeSection() {
	return [
		"## Keeping it current",
		"Forge manages this project. Run `forge update` to bring the files it generated up to date, and commit the `.forge` directory and every `forge.json` file, since they record what Forge generated.",
		"Forge rewrites this README as the project changes until you edit it. After that, it leaves the file to you.",
	].join("\n\n");
}
