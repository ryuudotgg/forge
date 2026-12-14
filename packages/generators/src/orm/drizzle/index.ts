import {
	defineAddon,
	ensuredModuleTarget,
	ensurePackageModule,
	leafTextFile,
	projectTarget,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
} from "@ryuugg/core";
import {
	type AuthField,
	type AuthFieldGroup,
	authPluginFields,
	authPluginTables,
} from "../../auth/plugins";
import type { Database } from "../../config";
import {
	type DrizzleAuthSchemaTemplate,
	databaseEnvVars,
	drizzleForeignKeys,
	drizzleKitCredentials,
	envFileLine,
	envRuntimeLines,
	envServerLines,
	resolveDatabaseProvider,
} from "../../data/providers";
import { deps } from "../../deps";
import { pmRun } from "../../pm";
import { catalogued } from "../../registry/types";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { templates } from "../../template";
import { catalogRef, typesNodeRef } from "../../versions";
import {
	databaseHostContributions,
	hostDriverDependencies,
} from "../host-drivers";
import { ormRecipes, sqliteResolver } from "../templates";
import {
	drizzleAuthSchemaValues,
	drizzleTableRelations,
	drizzleUserRelations,
} from "./auth-schema";

const authColumnTypes: Record<Database, Record<AuthField["type"], string>> = {
	postgresql: {
		string: "text()",
		boolean: "boolean()",
		date: "timestamp({ withTimezone: true })",
	},
	mysql: {
		string: "text()",
		boolean: "boolean()",
		date: "timestamp({ fsp: 3 })",
	},
	sqlite: {
		string: "text()",
		boolean: 'integer({ mode: "boolean" })',
		date: 'integer({ mode: "timestamp_ms" })',
	},
};

const sessionFieldIndent: Record<DrizzleAuthSchemaTemplate, string> = {
	auth: "    ",
	"auth.mysql": "  ",
	"auth.planetscale": "    ",
	"auth.sqlite": "    ",
};

type DrizzleRecipe = (typeof ormRecipes)[Extract<
	keyof typeof ormRecipes,
	`drizzle/${string}`
>];

function drizzleAuthFields(
	groups: ReadonlyArray<AuthFieldGroup>,
	dialect: Database,
	indent: string,
): string {
	return groups
		.map((group) => {
			const columns = group.map((field) => {
				const column =
					dialect === "mysql" && field.type === "string" && field.unique
						? "varchar({ length: 255 })"
						: authColumnTypes[dialect][field.type];
				const unique = field.unique ? ".unique()" : "";
				const defaultValue = field.default === false ? ".default(false)" : "";

				return `${indent}${field.name}: ${column}${unique}${defaultValue},\n`;
			});

			return `\n${columns.join("")}`;
		})
		.join("");
}

const drizzle = defineAddon<ResolvedForgeConfig, "drizzle", "nextjs">({
	id: "drizzle",
	name: "Drizzle",
	version: "0.1.0",
	category: "orm",
	exclusive: true,
	dependencies: [{ id: "typescript", type: "addon" }],
	targetMode: "single",
	when: (config) => config.orm === "drizzle",
	contribute: ({ commandVersions, config }) => {
		const slug = config.slug;

		const pm = config.pm;
		const provider = resolveDatabaseProvider(config);
		const envVars = databaseEnvVars(provider, "drizzle");

		const usesAuth = config.authentication === "better-auth";
		const userFields = authPluginFields(config, "user");
		const sessionFields = authPluginFields(config, "session");
		const tables = authPluginTables(config);
		const localFile = provider.drizzle.clientTemplate === "libsql";
		const vars = {
			SLUG: slug,
			AUTH_EXPORT: usesAuth ? 'export * from "./auth";\n' : "",
			SQLITE_IMPORT: localFile ? 'import { sqliteUrl } from "./sqlite";\n' : "",
			AUTH_USER_RELATIONS: drizzleUserRelations(tables),
			AUTH_TABLE_RELATIONS: drizzleTableRelations(tables),
			DATABASE_TYPE: provider.drizzle.databaseType,
			DRIZZLE_DRIVER: provider.drizzle.driver,
			ENV_RUNTIME: envRuntimeLines(envVars),
			ENV_SERVER: envServerLines(envVars),
			KIT_CREDENTIALS: drizzleKitCredentials(provider.drizzle),
			KIT_DIALECT: provider.drizzle.kitDialect,
			USER_PLUGIN_FIELDS: drizzleAuthFields(userFields, provider.dialect, "  "),
			SESSION_PLUGIN_FIELDS: `\n${drizzleAuthFields(
				sessionFields,
				provider.dialect,
				sessionFieldIndent[provider.drizzle.schemaTemplates.auth],
			)}`,
			...drizzleAuthSchemaValues(
				provider.drizzle.schemaTemplates.auth,
				tables,
				provider.dialect,
				drizzleForeignKeys(provider),
			),
		};

		const render = (recipe: DrizzleRecipe) => templates.render(recipe, vars);

		return [
			ensurePackageModule("db", "packages/db", {
				packageType: "library",
				template: { id: "db", version: 1 },
				capabilities: ["db", "drizzle"],
				slots: {},
			}),
			surfaceJson(ensuredModuleTarget("db"), "packageJson", {
				name: `@${slug}/db`,
				private: true,
				type: "module",
				exports: {
					".": "./src/index.ts",
					"./client": "./src/client.ts",
					"./relations": "./src/schema/relations.ts",
					"./schema": "./src/schema/index.ts",
					"./schema/*": "./src/schema/*.ts",
					"./env": "./env.ts",
					...(localFile ? { "./sqlite": "./sqlite.ts" } : {}),
				},
				scripts: {
					generate: pmRun(pm, "with-env", "drizzle-kit generate"),
					migrate: pmRun(pm, "with-env", "drizzle-kit migrate"),
					push: pmRun(pm, "with-env", "drizzle-kit push"),
					studio: pmRun(pm, "with-env", "drizzle-kit studio"),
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
				...provider.drizzle.runtimeDeps.map((key) => ({
					...catalogRef(key, config),
					type: "dependencies" as const,
				})),
				{ ...deps.t3OssEnvCore, type: "dependencies" },
				{ ...deps.drizzleOrm, type: "dependencies" },
				{ ...deps.drizzleZod, type: "dependencies" },
				{ ...deps.zod, type: "dependencies" },
				{
					name: `@${slug}/tsconfig`,
					version: "workspace:*",
					type: "devDependencies",
				},
				...provider.drizzle.devDeps.map((key) => ({
					...catalogRef(key, config),
					type: "devDependencies" as const,
				})),
				{ ...typesNodeRef(commandVersions), type: "devDependencies" },
				{ ...deps.dotenvCli, type: "devDependencies" },
				{ ...deps.drizzleKit, type: "devDependencies" },
				{ ...deps.typescript, type: "devDependencies" },
			]),

			leafTextFile(
				ensuredModuleTarget("db"),
				"env.ts",
				render(ormRecipes["drizzle/packages/db/env.ts"]),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"drizzle.config.ts",
				render(ormRecipes["drizzle/packages/db/drizzle.config.ts"]),
			),
			...(localFile
				? [
						leafTextFile(
							ensuredModuleTarget("db"),
							"sqlite.ts",
							sqliteResolver(),
						),
					]
				: []),
			leafTextFile(
				ensuredModuleTarget("db"),
				"src/client.ts",
				render(
					ormRecipes[
						`drizzle/packages/db/src/client.${provider.drizzle.clientTemplate}.ts`
					],
				),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"src/index.ts",
				render(ormRecipes["drizzle/packages/db/src/index.ts"]),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"src/schema/index.ts",
				render(ormRecipes["drizzle/packages/db/src/schema/index.ts"]),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"src/schema/relations.ts",
				render(
					usesAuth
						? ormRecipes["drizzle/packages/db/src/schema/relations.ts"]
						: ormRecipes["drizzle/packages/db/src/schema/relations.base.ts"],
				),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"src/schema/users/index.ts",
				render(ormRecipes["drizzle/packages/db/src/schema/users/index.ts"]),
			),
			leafTextFile(
				ensuredModuleTarget("db"),
				"src/schema/users/users.ts",
				render(
					ormRecipes[
						`drizzle/packages/db/src/schema/users/${provider.drizzle.schemaTemplates.users}.ts`
					],
				),
			),
			...(usesAuth
				? [
						leafTextFile(
							ensuredModuleTarget("db"),
							"src/schema/auth.ts",
							render(
								ormRecipes[
									`drizzle/packages/db/src/schema/${provider.drizzle.schemaTemplates.auth}.ts`
								],
							),
						),
					]
				: []),

			...databaseHostContributions(config),
			...hostDriverDependencies(config, provider.drizzle.runtimeDeps),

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
			...(localFile
				? [
						surfaceLines(projectTarget(), "gitignore", ["/local.db*"], {
							section: "Database",
						}),
					]
				: []),
		];
	},
});

export default catalogued(drizzle, {
	description:
		"Adds Drizzle ORM configuration, schema surfaces, and database tooling to a compatible app.",
	keywords: ["database", "drizzle", "orm", "sql"],
	summary: "Add Drizzle ORM support.",
});
