import { defineRecipe, marker } from "@ryuugg/core";
import { templates } from "../template";

export const ormRecipes = {
	"drizzle/packages/db/drizzle.config.ts": defineRecipe(
		"orm/drizzle/packages/db/drizzle.config.ts",
		{
			markers: {
				KIT_CREDENTIALS: marker.token,
				KIT_DIALECT: marker.token,
				SQLITE_IMPORT: marker.token,
			},
		},
	),
	"drizzle/packages/db/env.ts": defineRecipe("orm/drizzle/packages/db/env.ts", {
		markers: { ENV_RUNTIME: marker.token, ENV_SERVER: marker.token },
	}),
	"drizzle/packages/db/src/client.libsql.ts": defineRecipe(
		"orm/drizzle/packages/db/src/client.libsql.ts",
		{ markers: { SLUG: marker.tokens(3) } },
	),
	"drizzle/packages/db/src/client.mysql2.ts": defineRecipe(
		"orm/drizzle/packages/db/src/client.mysql2.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"drizzle/packages/db/src/client.neon-http.ts": defineRecipe(
		"orm/drizzle/packages/db/src/client.neon-http.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"drizzle/packages/db/src/client.node-postgres.ts": defineRecipe(
		"orm/drizzle/packages/db/src/client.node-postgres.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"drizzle/packages/db/src/client.planetscale-serverless.ts": defineRecipe(
		"orm/drizzle/packages/db/src/client.planetscale-serverless.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"drizzle/packages/db/src/client.postgres-js.ts": defineRecipe(
		"orm/drizzle/packages/db/src/client.postgres-js.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"drizzle/packages/db/src/client.turso.ts": defineRecipe(
		"orm/drizzle/packages/db/src/client.turso.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"drizzle/packages/db/src/index.ts": defineRecipe(
		"orm/drizzle/packages/db/src/index.ts",
		{
			markers: {
				DATABASE_TYPE: marker.token,
				DRIZZLE_DRIVER: marker.token,
				SLUG: marker.token,
			},
		},
	),
	"drizzle/packages/db/src/schema/auth.mysql.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/auth.mysql.ts",
		{
			markers: {
				AUTH_TABLES: marker.span("// __AUTH_TABLES__\n"),
				CORE_IMPORT: marker.token,
				SQL_IMPORT: marker.span("// __SQL_IMPORT__\n"),
				SESSION_PLUGIN_FIELDS: marker.span(
					"\n  // __SESSION_PLUGIN_FIELDS__\n",
				),
			},
		},
	),
	"drizzle/packages/db/src/schema/auth.planetscale.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/auth.planetscale.ts",
		{
			markers: {
				AUTH_TABLES: marker.span("// __AUTH_TABLES__\n"),
				CORE_IMPORT: marker.token,
				SQL_IMPORT: marker.span("// __SQL_IMPORT__\n"),
				SESSION_PLUGIN_FIELDS: marker.span(
					"\n    // __SESSION_PLUGIN_FIELDS__\n",
				),
			},
		},
	),
	"drizzle/packages/db/src/schema/auth.sqlite.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/auth.sqlite.ts",
		{
			markers: {
				AUTH_TABLES: marker.span("// __AUTH_TABLES__\n"),
				CORE_IMPORT: marker.token,
				SESSION_PLUGIN_FIELDS: marker.span(
					"\n    // __SESSION_PLUGIN_FIELDS__\n",
				),
			},
		},
	),
	"drizzle/packages/db/src/schema/auth.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/auth.ts",
		{
			markers: {
				AUTH_TABLES: marker.span("// __AUTH_TABLES__\n"),
				CORE_IMPORT: marker.token,
				SESSION_PLUGIN_FIELDS: marker.span(
					"\n    // __SESSION_PLUGIN_FIELDS__\n",
				),
			},
		},
	),
	"drizzle/packages/db/src/schema/index.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/index.ts",
		{ markers: { AUTH_EXPORT: marker.token } },
	),
	"drizzle/packages/db/src/schema/relations.base.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/relations.base.ts",
		{ markers: { SLUG: marker.token } },
	),
	"drizzle/packages/db/src/schema/relations.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/relations.ts",
		{
			markers: {
				AUTH_TABLE_RELATIONS: marker.span("__AUTH_TABLE_RELATIONS__\n"),
				AUTH_USER_RELATIONS: marker.span("__AUTH_USER_RELATIONS__\n"),
				SLUG: marker.token,
			},
		},
	),
	"drizzle/packages/db/src/schema/users/index.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/users/index.ts",
	),
	"drizzle/packages/db/src/schema/users/users.mysql.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/users/users.mysql.ts",
		{
			markers: {
				USER_PLUGIN_FIELDS: marker.span("  // __USER_PLUGIN_FIELDS__\n"),
			},
		},
	),
	"drizzle/packages/db/src/schema/users/users.sqlite.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/users/users.sqlite.ts",
		{
			markers: {
				USER_PLUGIN_FIELDS: marker.span("  // __USER_PLUGIN_FIELDS__\n"),
			},
		},
	),
	"drizzle/packages/db/src/schema/users/users.ts": defineRecipe(
		"orm/drizzle/packages/db/src/schema/users/users.ts",
		{
			markers: {
				USER_PLUGIN_FIELDS: marker.span("  // __USER_PLUGIN_FIELDS__\n"),
			},
		},
	),
	"prisma/packages/db/env.ts": defineRecipe("orm/prisma/packages/db/env.ts", {
		markers: { ENV_RUNTIME: marker.token, ENV_SERVER: marker.token },
	}),
	"prisma/packages/db/prisma.config.database-url.ts": defineRecipe(
		"orm/prisma/packages/db/prisma.config.database-url.ts",
	),
	"prisma/packages/db/prisma.config.direct-url.ts": defineRecipe(
		"orm/prisma/packages/db/prisma.config.direct-url.ts",
	),
	"prisma/packages/db/prisma.config.local-file.ts": defineRecipe(
		"orm/prisma/packages/db/prisma.config.local-file.ts",
	),
	"prisma/packages/db/prisma.config.turso.ts": defineRecipe(
		"orm/prisma/packages/db/prisma.config.turso.ts",
	),
	"prisma/packages/db/prisma/schema.base.prisma": defineRecipe(
		"orm/prisma/packages/db/prisma/schema.base.prisma",
		{
			markers: {
				DATASOURCE_PROVIDER: marker.token,
				RELATION_MODE: marker.token,
				TEXT: marker.tokens(2),
				TIMESTAMPTZ: marker.tokens(2),
			},
		},
	),
	"prisma/packages/db/prisma/schema.prisma": defineRecipe(
		"orm/prisma/packages/db/prisma/schema.prisma",
		{
			markers: {
				AUTH_TABLES: marker.span("__AUTH_TABLES__\n"),
				AUTH_USER_RELATIONS: marker.span("__AUTH_USER_RELATIONS__\n"),
				DATASOURCE_PROVIDER: marker.token,
				RELATION_MODE: marker.token,
				SESSION_PLUGIN_FIELDS: marker.span("  // __SESSION_PLUGIN_FIELDS__\n"),
				TEXT: marker.tokens(13),
				TIMESTAMPTZ: marker.tokens(12),
				USER_PLUGIN_FIELDS: marker.span("  // __USER_PLUGIN_FIELDS__\n"),
			},
		},
	),
	"prisma/packages/db/src/client.better-sqlite3.ts": defineRecipe(
		"orm/prisma/packages/db/src/client.better-sqlite3.ts",
		{ markers: { SLUG: marker.tokens(3) } },
	),
	"prisma/packages/db/src/client.libsql.ts": defineRecipe(
		"orm/prisma/packages/db/src/client.libsql.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"prisma/packages/db/src/client.mariadb.ts": defineRecipe(
		"orm/prisma/packages/db/src/client.mariadb.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"prisma/packages/db/src/client.neon.ts": defineRecipe(
		"orm/prisma/packages/db/src/client.neon.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"prisma/packages/db/src/client.pg.ts": defineRecipe(
		"orm/prisma/packages/db/src/client.pg.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"prisma/packages/db/src/client.planetscale.ts": defineRecipe(
		"orm/prisma/packages/db/src/client.planetscale.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"prisma/packages/db/src/index.ts": defineRecipe(
		"orm/prisma/packages/db/src/index.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"sqlite-path": defineRecipe("orm/sqlite-path", {
		markers: {
			ROOT: marker.token,
			OUTSIDE: marker.token,
			INSIDE: marker.token,
		},
	}),
	"sqlite.ts": defineRecipe("orm/sqlite.ts", {
		markers: { PATH_CHECK: marker.span("  __PATH_CHECK__\n") },
	}),
};

export function sqliteResolver() {
	const pathCheck = templates.render(ormRecipes["sqlite-path"], {
		ROOT: "workspaceRoot(process.cwd())",
		OUTSIDE: `    throw new Error(
      \`DATABASE_URL points outside the repository: \${url} resolves to \${file}. Relative SQLite paths resolve against the repository root, for example file:./local.db.\`,
    );`,
		INSIDE: `  mkdirSync(dirname(file), { recursive: true });
  return file;`,
	});

	return templates.render(ormRecipes["sqlite.ts"], {
		PATH_CHECK: `\n${pathCheck}`,
	});
}
