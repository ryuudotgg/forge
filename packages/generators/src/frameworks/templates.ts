import { defineRecipe, marker } from "@ryuugg/core";

export const frameworkRecipes = {
	"elysia/env.ts": defineRecipe("frameworks/elysia/env.ts", {
		markers: {
			WEB_URL_SCHEMA: marker.token,
			WEB_URLS_SCHEMA: marker.span("    // __WEB_URLS_SCHEMA__\n"),
			WEB_ORIGINS: marker.span("// __WEB_ORIGINS__\n"),
		},
	}),
	"elysia/src/app.ts": defineRecipe("frameworks/elysia/src/app.ts", {
		markers: {
			ALLOWED_HEADERS: marker.token,
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			AUTH_ROUTE: marker.span("// __AUTH_ROUTE__\n"),
			TRPC_IMPORT: marker.span("// __TRPC_IMPORT__\n"),
			TRPC_ROUTE: marker.span("// __TRPC_ROUTE__\n"),
		},
	}),
	"elysia/src/index.ts": defineRecipe("frameworks/elysia/src/index.ts"),
	"elysia/tsdown.config.ts": defineRecipe(
		"frameworks/elysia/tsdown.config.ts",
		{
			markers: { SLUG: marker.token },
		},
	),
	"expo/app.json": defineRecipe("frameworks/expo/app.json", {
		markers: { SCHEME: marker.token, SLUG: marker.tokens(2) },
	}),
	"expo/env.ts": defineRecipe("frameworks/expo/env.ts", {
		markers: { SERVER_ORIGIN: marker.token },
	}),
	"expo/src/app/_layout.tsx": defineRecipe(
		"frameworks/expo/src/app/_layout.tsx",
		{
			markers: { GLOBAL_CSS_IMPORT: marker.span("// __GLOBAL_CSS_IMPORT__\n") },
		},
	),
	"expo/src/app/index.nativewind.tsx": defineRecipe(
		"frameworks/expo/src/app/index.nativewind.tsx",
	),
	"expo/src/app/index.tsx": defineRecipe("frameworks/expo/src/app/index.tsx"),
	"express/env.ts": defineRecipe("frameworks/express/env.ts", {
		markers: {
			WEB_URLS_SCHEMA: marker.span("    // __WEB_URLS_SCHEMA__\n"),
			WEB_ORIGINS: marker.span("// __WEB_ORIGINS__\n"),
		},
	}),
	"express/src/app.ts": defineRecipe("frameworks/express/src/app.ts", {
		markers: {
			ALLOWED_HEADERS: marker.token,
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			AUTH_ROUTE: marker.span("// __AUTH_ROUTE__\n"),
			TRPC_IMPORT: marker.span("// __TRPC_IMPORT__\n"),
			TRPC_ROUTE: marker.span("// __TRPC_ROUTE__\n"),
		},
	}),
	"express/src/index.ts": defineRecipe("frameworks/express/src/index.ts"),
	"express/tsdown.config.ts": defineRecipe(
		"frameworks/express/tsdown.config.ts",
		{ markers: { SLUG: marker.token } },
	),
	"fastify/env.ts": defineRecipe("frameworks/fastify/env.ts", {
		markers: {
			WEB_URLS_SCHEMA: marker.span("    // __WEB_URLS_SCHEMA__\n"),
			WEB_ORIGINS: marker.span("// __WEB_ORIGINS__\n"),
		},
	}),
	"fastify/src/app.ts": defineRecipe("frameworks/fastify/src/app.ts", {
		markers: {
			ALLOWED_HEADERS: marker.token,
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			AUTH_ROUTE: marker.span("// __AUTH_ROUTE__\n"),
			TRPC_IMPORT: marker.span("// __TRPC_IMPORT__\n"),
			TRPC_ROUTE: marker.span("// __TRPC_ROUTE__\n"),
		},
	}),
	"fastify/src/index.ts": defineRecipe("frameworks/fastify/src/index.ts"),
	"fastify/tsdown.config.ts": defineRecipe(
		"frameworks/fastify/tsdown.config.ts",
		{ markers: { SLUG: marker.token } },
	),
	"favicon.svg": defineRecipe("frameworks/favicon.svg"),
	"home/home.tsx": defineRecipe("frameworks/home/home.tsx", {
		markers: {
			HOME_DECLARATION: marker.token,
			HOME_IMPORTS: marker.span("__HOME_IMPORTS__\n"),
			HOME_SECTIONS: marker.token,
			PROJECT_HEADING: marker.token,
		},
	}),
	"hono/env.ts": defineRecipe("frameworks/hono/env.ts", {
		markers: {
			REDIS_SCHEMA: marker.span("    __REDIS_SCHEMA__\n"),
			WEB_URL_SCHEMA: marker.token,
			WEB_URLS_SCHEMA: marker.span("    // __WEB_URLS_SCHEMA__\n"),
			WEB_ORIGINS: marker.span("// __WEB_ORIGINS__\n"),
		},
	}),
	"hono/src/app.ts": defineRecipe("frameworks/hono/src/app.ts", {
		markers: {
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			AUTH_ROUTE: marker.span("// __AUTH_ROUTE__\n"),
			TRPC_IMPORT: marker.span("// __TRPC_IMPORT__\n"),
			TRPC_ROUTE: marker.span("// __TRPC_ROUTE__\n"),
		},
	}),
	"hono/src/index.ts": defineRecipe("frameworks/hono/src/index.ts", {
		markers: {
			CACHE_IMPORT: marker.span("__CACHE_IMPORT__\n"),
			CLOSE_CACHE: marker.span("  __CLOSE_CACHE__\n"),
		},
	}),
	"hono/tsdown.config.ts": defineRecipe("frameworks/hono/tsdown.config.ts", {
		markers: { SLUG: marker.token },
	}),
	"nextjs/app/layout.tsx": defineRecipe("frameworks/nextjs/app/layout.tsx", {
		markers: {
			HTML_CLASS_NAME: marker.token,
			PROJECT_NAME: marker.token,
			UI_IMPORTS: marker.span("// __UI_IMPORTS__\n"),
		},
	}),
	"nextjs/app/providers.tsx": defineRecipe(
		"frameworks/nextjs/app/providers.tsx",
		{
			markers: {
				PROVIDER_CHILDREN: marker.token,
				PROVIDER_IMPORTS: marker.token,
			},
		},
	),
	"nextjs/env.ts": defineRecipe("frameworks/nextjs/env.ts", {
		markers: {
			SERVER_ENV: marker.span("  // __SERVER_ENV__\n"),
			SERVER_RUNTIME: marker.span(
				"  // __SERVER_RUNTIME__\n  experimental__runtimeEnv: process.env,\n",
			),
		},
	}),
	"nextjs/next.config.ts": defineRecipe("frameworks/nextjs/next.config.ts", {
		markers: {
			LOGGING: marker.span("  __LOGGING__,\n"),
			TRANSPILE_PACKAGES: marker.token,
		},
	}),
	"nextjs/proxy.ts": defineRecipe("frameworks/nextjs/proxy.ts", {
		markers: { RPC_ID: marker.token },
	}),
	"react-router/app/providers.tsx": defineRecipe(
		"frameworks/react-router/app/providers.tsx",
		{
			markers: {
				RPC_ID: marker.tokens(2),
				TRPC_ENTRY: marker.span("  // __TRPC_ENTRY__\n"),
				TRPC_IMPORT: marker.span("// __TRPC_IMPORT__\n"),
			},
		},
	),
	"react-router/app/root.tsx": defineRecipe(
		"frameworks/react-router/app/root.tsx",
		{
			markers: {
				UI_IMPORTS: marker.span("// __UI_IMPORTS__\n"),
				UI_STYLESHEET: marker.span("  // __UI_STYLESHEET__\n"),
			},
		},
	),
	"react-router/app/routes.ts": defineRecipe(
		"frameworks/react-router/app/routes.ts",
		{ markers: { ROUTES: marker.token, ROUTE_IMPORT: marker.token } },
	),
	"react-router/app/routes/home.tsx": defineRecipe(
		"frameworks/react-router/app/routes/home.tsx",
		{ markers: { PROJECT_NAME: marker.tokens(2) } },
	),
	"react-router/env.ts": defineRecipe("frameworks/react-router/env.ts", {
		markers: {
			SERVER_ENV: marker.span("  // __SERVER_ENV__\n  client: {},\n"),
		},
	}),
	"react-router/react-router.config.ts": defineRecipe(
		"frameworks/react-router/react-router.config.ts",
	),
	"react-router/server.mjs": defineRecipe("frameworks/react-router/server.mjs"),
	"react-router/vite.config.ts": defineRecipe(
		"frameworks/react-router/vite.config.ts",
		{
			markers: {
				DEV_SERVER_CORS: marker.span("  // __DEV_SERVER_CORS__\n"),
				TAILWIND_IMPORT: marker.span("// __TAILWIND_IMPORT__\n"),
				TAILWIND_PLUGIN: marker.span("/* __TAILWIND_PLUGIN__ */ "),
			},
		},
	),
	"tanstack-router/env.ts": defineRecipe("frameworks/tanstack-router/env.ts", {
		markers: {
			SERVER_ENV: marker.span("  // __SERVER_ENV__\n  client: {},\n"),
		},
	}),
	"tanstack-router/index.html": defineRecipe(
		"frameworks/tanstack-router/index.html",
		{ markers: { PROJECT_NAME: marker.token } },
	),
	"tanstack-router/src/main.tsx": defineRecipe(
		"frameworks/tanstack-router/src/main.tsx",
	),
	"tanstack-router/src/providers.tsx": defineRecipe(
		"frameworks/tanstack-router/src/providers.tsx",
		{
			markers: {
				RPC_ID: marker.tokens(2),
				TRPC_ENTRY: marker.span("  // __TRPC_ENTRY__\n"),
				TRPC_IMPORT: marker.span("// __TRPC_IMPORT__\n"),
			},
		},
	),
	"tanstack-router/src/routeTree.gen.ts": defineRecipe(
		"frameworks/tanstack-router/src/routeTree.gen.ts",
	),
	"tanstack-router/src/router.tsx": defineRecipe(
		"frameworks/tanstack-router/src/router.tsx",
	),
	"tanstack-router/src/routes/__root.tsx": defineRecipe(
		"frameworks/tanstack-router/src/routes/__root.tsx",
		{ markers: { UI_IMPORTS: marker.span("// __UI_IMPORTS__\n") } },
	),
	"tanstack-router/src/routes/index.tsx": defineRecipe(
		"frameworks/tanstack-router/src/routes/index.tsx",
	),
	"tanstack-router/vite.config.ts": defineRecipe(
		"frameworks/tanstack-router/vite.config.ts",
		{
			markers: {
				TAILWIND_IMPORT: marker.span("// __TAILWIND_IMPORT__\n"),
				TAILWIND_PLUGIN: marker.span("    __TAILWIND_PLUGIN__\n"),
			},
		},
	),
	"tanstack-start/env.ts": defineRecipe("frameworks/tanstack-start/env.ts", {
		markers: {
			SERVER_ENV: marker.span("  // __SERVER_ENV__\n  client: {},\n"),
		},
	}),
	"tanstack-start/server.mjs": defineRecipe(
		"frameworks/tanstack-start/server.mjs",
	),
	"tanstack-start/src/providers.tsx": defineRecipe(
		"frameworks/tanstack-start/src/providers.tsx",
		{
			markers: {
				RPC_ID: marker.tokens(2),
				TRPC_ENTRY: marker.span("  // __TRPC_ENTRY__\n"),
				TRPC_IMPORT: marker.span("// __TRPC_IMPORT__\n"),
			},
		},
	),
	"tanstack-start/src/routeTree.gen.ts": defineRecipe(
		"frameworks/tanstack-start/src/routeTree.gen.ts",
	),
	"tanstack-start/src/router.tsx": defineRecipe(
		"frameworks/tanstack-start/src/router.tsx",
	),
	"tanstack-start/src/routes/__root.tsx": defineRecipe(
		"frameworks/tanstack-start/src/routes/__root.tsx",
		{
			markers: {
				HEAD_LINKS: marker.span("    // __HEAD_LINKS__\n"),
				PROJECT_NAME: marker.token,
				UI_IMPORTS: marker.span("// __UI_IMPORTS__\n"),
			},
		},
	),
	"tanstack-start/src/routes/index.tsx": defineRecipe(
		"frameworks/tanstack-start/src/routes/index.tsx",
	),
	"tanstack-start/vite.config.ts": defineRecipe(
		"frameworks/tanstack-start/vite.config.ts",
		{
			markers: {
				DEV_SERVER_CORS: marker.span("  // __DEV_SERVER_CORS__\n"),
				TAILWIND_IMPORT: marker.span("// __TAILWIND_IMPORT__\n"),
				TAILWIND_PLUGIN: marker.span("/* __TAILWIND_PLUGIN__ */ "),
			},
		},
	),
};

export type FrameworkRecipe<Path extends keyof typeof frameworkRecipes> =
	(typeof frameworkRecipes)[Path];
