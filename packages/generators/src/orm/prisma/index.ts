import {
	defineAddon,
	ensuredModuleTarget,
	ensurePackageModule,
	leafTextFile,
	projectTarget,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceScripts,
} from "@ryuugg/core";
import {
	type AuthField,
	type AuthFieldGroup,
	authPluginFields,
	authPluginTables,
} from "../../auth/plugins";
import {
	envFileLine,
	envRuntimeLines,
	envServerLines,
	type PrismaDatasourceProvider,
	resolveDatabaseProvider,
} from "../../data/providers";
import { deps } from "../../deps";
import { installHook, pmRun, pmRunIn } from "../../pm";
import { catalogued } from "../../registry/types";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { templates } from "../../template";
import { catalogRef, typesNodeRef } from "../../versions";
import {
	databaseHostContributions,
	hostDriverDependencies,
} from "../host-drivers";
import { ormRecipes } from "../templates";
import { prismaUserRelations, renderPrismaAuthTables } from "./auth-schema";

const authFieldTypes: Record<AuthField["type"], string> = {
	string: "String?",
	boolean: "Boolean?",
	date: "DateTime?",
};

interface PrismaNativeTypes {
	readonly text: string;
	readonly timestamptz: string;
}

type PrismaRecipe = (typeof ormRecipes)[Extract<
	keyof typeof ormRecipes,
	`prisma/${string}`
>];

function prismaNativeTypes(
	datasource: PrismaDatasourceProvider,
): PrismaNativeTypes {
	return {
		text: datasource === "mysql" ? " @db.Text" : "",
		timestamptz: datasource === "postgresql" ? " @db.Timestamptz" : "",
	};
}

function prismaAuthFields(
	groups: ReadonlyArray<AuthFieldGroup>,
	datasource: PrismaDatasourceProvider,
): string {
	if (groups.length === 0) return "";

	const native = prismaNativeTypes(datasource);
	const fields = groups.flat();
	const nameWidth = Math.max(...fields.map(({ name }) => name.length));
	const typeWidth = Math.max(
		...fields.map(({ type }) => authFieldTypes[type].length),
	);

	return groups
		.map((group) => {
			const columns = group.map((field) => {
				const snakeName = field.name.replace(
					/[A-Z]/g,
					(letter) => `_${letter.toLowerCase()}`,
				);

				const attributes = [
					...(field.unique ? ["@unique"] : []),
					...(field.default === false ? ["@default(false)"] : []),
					...(snakeName !== field.name ? [`@map("${snakeName}")`] : []),
				];

				const fieldType = authFieldTypes[field.type];
				const hasNativeAttribute =
					(field.type === "string" &&
						!field.unique &&
						datasource === "mysql") ||
					(field.type === "date" && datasource === "postgresql");

				const definition =
					attributes.length > 0 || hasNativeAttribute
						? `${fieldType.padEnd(typeWidth)}${attributes.length > 0 ? ` ${attributes.join(" ")}` : ""}`
						: fieldType;

				const nativeType =
					field.type === "date"
						? native.timestamptz
						: field.type === "string" && !field.unique
							? native.text
							: "";

				return `  ${field.name.padEnd(nameWidth)} ${definition}${nativeType}\n`;
			});

			return `\n${columns.join("")}`;
		})
		.join("");
}

const prisma = defineAddon<ResolvedForgeConfig, "prisma", "nextjs">({
	id: "prisma",
	name: "Prisma",
	version: "0.1.0",
	category: "orm",
	exclusive: true,
	dependencies: [{ id: "typescript", type: "addon" }],
	targetMode: "single",
	when: (config) => config.orm === "prisma",
	contribute: ({ commandVersions, config }) => {
		const slug = config.slug;

		const pm = config.pm;
		const provider = resolveDatabaseProvider(config);

		const usesAuth = config.authentication === "better-auth";
		const envVars = provider.prisma.envVars ?? provider.envVars;
		const emulatesRelations = provider.prisma.relationMode !== undefined;
		const localFile = provider.prisma.configTemplate === "local-file";
		const tables = authPluginTables(config);
		const native = prismaNativeTypes(provider.prisma.datasourceProvider);
		const vars = {
			SLUG: slug,
			AUTH_USER_RELATIONS: prismaUserRelations(tables),
			AUTH_TABLES: renderPrismaAuthTables(
				tables,
				provider.prisma.datasourceProvider,
			),
			DATASOURCE_PROVIDER: provider.prisma.datasourceProvider,
			ENV_RUNTIME: envRuntimeLines(envVars),
			ENV_SERVER: envServerLines(envVars),
			RELATION_MODE: emulatesRelations
				? `\n  relationMode = "${provider.prisma.relationMode}"`
				: "",
			USER_PLUGIN_FIELDS: prismaAuthFields(
				authPluginFields(config, "user"),
				provider.prisma.datasourceProvider,
			),
			SESSION_PLUGIN_FIELDS: prismaAuthFields(
				authPluginFields(config, "session"),
				provider.prisma.datasourceProvider,
			),
			TEXT: native.text,
			TIMESTAMPTZ: native.timestamptz,
		};

		const render = (recipe: PrismaRecipe) => templates.render(recipe, vars);
		return [
			ensurePackageModule("db", "packages/db", {
				packageType: "library",
				template: { id: "db", version: 1 },
				capabilities: ["db", "prisma"],
				slots: {},
			}),
			surfaceJson(ensuredModuleTarget("db"), "packageJson", {
				name: `@${slug}/db`,
				private: true,
				type: "module",
				exports: {
					".": "./src/index.ts",
					"./client": "./src/client.ts",
					"./env": "./env.ts",
					...(localFile ? { "./sqlite": "./sqlite.ts" } : {}),
					"./generated/*": "./src/generated/*.ts",
				},
				scripts: {
					generate: "prisma generate",
					migrate: pmRun(pm, "with-env", "prisma migrate dev"),
					push: pmRun(pm, "with-env", "prisma db push"),
					studio: pmRun(pm, "with-env", "prisma studio"),
					typecheck: "tsc --noEmit",
					"with-env": "dotenv -e ../../.env --",
				},
			}),
			surfaceJson(ensuredModuleTarget("db"), "tsconfig", {
				extends: `@${slug}/tsconfig/base.json`,
				compilerOptions: {
					types: ["node"],
					paths: { [`@${slug}/db/*`]: ["./src/*"] },
				},
				include: ["./src", "./*.ts"],
				exclude: ["node_modules"],
			}),
			surfaceDependencies(ensuredModuleTarget("db"), "packageJson", [
				...provider.prisma.runtimeDeps.map((key) => ({
					...catalogRef(key, config),
					type: "dependencies" as const,
				})),
				{ ...deps.t3OssEnvCore, type: "dependencies" },
				{ ...deps.prismaClient, type: "dependencies" },
				{ ...deps.zod, type: "dependencies" },
				{
					name: `@${slug}/tsconfig`,
					version: "workspace:*",
					type: "devDependencies",
				},
				...provider.prisma.devDeps.map((key) => ({
					...catalogRef(key, config),
					type: "devDependencies" as const,
				})),
				{ ...typesNodeRef(commandVersions), type: "devDependencies" },
				{ ...deps.dotenvCli, type: "devDependencies" },
				{ ...deps.prisma, type: "devDependencies" },
				{ ...deps.typescript, type: "devDependencies" },
			]),

			leafTextFile(
				ensuredModuleTarget("db"),
				"env.ts",
				render(ormRecipes["prisma/packages/db/env.ts"]),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"prisma.config.ts",
				render(
					ormRecipes[
						`prisma/packages/db/prisma.config.${provider.prisma.configTemplate}.ts`
					],
				),
			),
			...(localFile
				? [
						leafTextFile(
							ensuredModuleTarget("db"),
							"sqlite.ts",
							templates.render(ormRecipes["sqlite.ts"], {}),
						),
					]
				: []),
			leafTextFile(
				ensuredModuleTarget("db"),
				"prisma/schema.prisma",
				render(
					usesAuth
						? ormRecipes["prisma/packages/db/prisma/schema.prisma"]
						: ormRecipes["prisma/packages/db/prisma/schema.base.prisma"],
				),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"src/client.ts",
				render(
					ormRecipes[
						`prisma/packages/db/src/client.${provider.prisma.clientTemplate}.ts`
					],
				),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"src/index.ts",
				render(ormRecipes["prisma/packages/db/src/index.ts"]),
			),

			...databaseHostContributions(config),
			...hostDriverDependencies(config, provider.prisma.runtimeDeps),

			surfaceLines(
				projectTarget(),
				"rootEnv",
				envVars.map(({ name, value }) => envFileLine(name, value)),
				{ section: "Database" },
			),
			surfaceLines(
				projectTarget(),
				"rootEnvExample",
				envVars.map(({ name, example }) => envFileLine(name, example)),
				{ section: "Database" },
			),
			surfaceLines(
				projectTarget(),
				"gitignore",
				[
					"packages/db/src/generated/",
					...(localFile ? ["/local.db*"] : []),
					...(provider.prisma.configTemplate === "turso"
						? ["/packages/db/prisma/local.db*"]
						: []),
				],
				{ section: "Prisma" },
			),

			// The generated client lives in the db package's source tree and is
			// gitignored, so a fresh checkout has to regenerate it on install.
			surfaceScripts(projectTarget(), "rootPackageJson", {
				postinstall: installHook(
					"prisma",
					pmRunIn(pm, { name: `@${slug}/db`, path: "packages/db" }, "generate"),
					"packages/db",
				),
			}),
		];
	},
});

export default catalogued(prisma, {
	description:
		"Adds Prisma ORM configuration, schema, and database tooling to a compatible app.",
	keywords: ["database", "orm", "prisma", "sql"],
	summary: "Add Prisma ORM support.",
});
