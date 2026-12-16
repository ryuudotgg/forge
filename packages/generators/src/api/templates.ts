import { defineRecipe, marker } from "@ryuugg/core";

export const apiRecipes = {
	"client-cors.ts": defineRecipe("api/client-cors.ts", {
		markers: { WEB_ORIGINS: marker.token },
	}),
	"headers-from-request.ts": defineRecipe("api/headers-from-request.ts", {
		markers: { REQUEST_TYPE: marker.token },
	}),
	"orpc/expo/client.ts": defineRecipe("api/orpc/expo/client.ts", {
		markers: {
			AUTH_HEADERS: marker.span("  __AUTH_HEADERS__,\n"),
			AUTH_IMPORT: marker.span("__AUTH_IMPORT__;\n"),
			SLUG: marker.token,
		},
	}),
	"orpc/limit-body.ts": defineRecipe("api/orpc/limit-body.ts"),
	"orpc/packages/orpc/src/index.ts": defineRecipe(
		"api/orpc/packages/orpc/src/index.ts",
	),
	"orpc/packages/orpc/src/orpc.ts": defineRecipe(
		"api/orpc/packages/orpc/src/orpc.ts",
		{
			markers: {
				AUTH_IMPORT: marker.span("__AUTH_IMPORT__;\n"),
				DB_CTX_VALUE: marker.span("__DB_CTX_VALUE__, "),
				DB_IMPORT: marker.span("__DB_IMPORT__;\n"),
				SESSION_RESOLVE: marker.token,
				SESSION_TYPE: marker.token,
			},
		},
	),
	"orpc/packages/orpc/src/router.ts": defineRecipe(
		"api/orpc/packages/orpc/src/router.ts",
		{
			markers: {
				ME_PROCEDURE: marker.span("  __ME_PROCEDURE__,\n"),
				PROTECTED_IMPORT: marker.span("__PROTECTED_IMPORT__, "),
			},
		},
	),
	"orpc/request/client.nextjs.ts": defineRecipe(
		"api/orpc/request/client.nextjs.ts",
	),
	"orpc/request/client.tanstack-start.ts": defineRecipe(
		"api/orpc/request/client.tanstack-start.ts",
		{ markers: { SLUG: marker.token } },
	),
	"orpc/request/client.ts": defineRecipe("api/orpc/request/client.ts", {
		markers: {
			SERVER_CLIENT: marker.token,
			SERVER_CLIENT_FALLBACK: marker.token,
			SLUG: marker.token,
		},
	}),
	"orpc/request/server.ts": defineRecipe("api/orpc/request/server.ts", {
		markers: { SLUG: marker.token },
	}),
	"orpc/routes/elysia/orpc.ts": defineRecipe("api/orpc/routes/elysia/orpc.ts", {
		markers: { SLUG: marker.token },
	}),
	"orpc/routes/express/orpc.ts": defineRecipe(
		"api/orpc/routes/express/orpc.ts",
		{
			markers: {
				HEADERS_FROM_REQUEST: marker.token,
				LIMIT_BODY: marker.token,
				SLUG: marker.token,
			},
		},
	),
	"orpc/routes/fastify/orpc.ts": defineRecipe(
		"api/orpc/routes/fastify/orpc.ts",
		{
			markers: {
				HEADERS_FROM_REQUEST: marker.token,
				LIMIT_BODY: marker.token,
				SLUG: marker.token,
			},
		},
	),
	"orpc/routes/hono/orpc.ts": defineRecipe("api/orpc/routes/hono/orpc.ts", {
		markers: { SLUG: marker.token },
	}),
	"orpc/routes/nextjs/route.ts": defineRecipe(
		"api/orpc/routes/nextjs/route.ts",
		{ markers: { SLUG: marker.token } },
	),
	"orpc/routes/react-router/api.orpc.$.ts": defineRecipe(
		"api/orpc/routes/react-router/api.orpc.$.ts",
		{
			markers: {
				CORS_IMPORT: marker.span("// __CORS_IMPORT__\n"),
				CORS_HANDLER: marker.tokens(2),
				SLUG: marker.token,
			},
		},
	),
	"orpc/routes/tanstack-start/$.ts": defineRecipe(
		"api/orpc/routes/tanstack-start/$.ts",
		{
			markers: {
				CORS_IMPORT: marker.span("// __CORS_IMPORT__\n"),
				CORS_OPEN: marker.tokens(2),
				CORS_CLOSE: marker.tokens(2),
				CORS_OPTIONS: marker.span("      // __CORS_OPTIONS__\n"),
				SLUG: marker.token,
			},
		},
	),
	"orpc/routes/tanstack-start/orpc-example.auth.tsx": defineRecipe(
		"api/orpc/routes/tanstack-start/orpc-example.auth.tsx",
		{ markers: { PROJECT_HEADING: marker.token } },
	),
	"orpc/routes/tanstack-start/orpc-example.tsx": defineRecipe(
		"api/orpc/routes/tanstack-start/orpc-example.tsx",
		{ markers: { PROJECT_HEADING: marker.token } },
	),
	"orpc/rsc/health.tsx": defineRecipe("api/orpc/rsc/health.tsx"),
	"orpc/rsc/page.tsx": defineRecipe("api/orpc/rsc/page.tsx", {
		markers: { PROJECT_HEADING: marker.token },
	}),
	"orpc/rsc/server.ts": defineRecipe("api/orpc/rsc/server.ts", {
		markers: { SLUG: marker.token },
	}),
	"orpc/web/api-status.tsx": defineRecipe("api/orpc/web/api-status.tsx"),
	"orpc/web/client.ts": defineRecipe("api/orpc/web/client.ts", {
		markers: {
			ENV_IMPORT: marker.token,
			SERVER_URL: marker.token,
			SLUG: marker.token,
		},
	}),
	"orpc/web/react.tsx": defineRecipe("api/orpc/web/react.tsx", {
		markers: { CLIENT_DIRECTIVE: marker.span("__CLIENT_DIRECTIVE__\n") },
	}),
	"trpc/expo/client.ts": defineRecipe("api/trpc/expo/client.ts", {
		markers: {
			AUTH_HEADERS: marker.span("      // __AUTH_HEADERS__\n"),
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			SLUG: marker.token,
		},
	}),
	"trpc/packages/trpc/src/index.ts": defineRecipe(
		"api/trpc/packages/trpc/src/index.ts",
	),
	"trpc/packages/trpc/src/root.ts": defineRecipe(
		"api/trpc/packages/trpc/src/root.ts",
	),
	"trpc/packages/trpc/src/trpc.ts": defineRecipe(
		"api/trpc/packages/trpc/src/trpc.ts",
		{
			markers: {
				AUTH_TYPE_IMPORT: marker.token,
				CTX_AUTH_PARAM: marker.token,
				DB_CTX_TYPE: marker.token,
				DB_CTX_VALUE: marker.token,
				DB_IMPORT: marker.token,
				SESSION_RESOLVE: marker.token,
				SESSION_TYPE: marker.token,
			},
		},
	),
	"trpc/request/server.ts": defineRecipe("api/trpc/request/server.ts", {
		markers: {
			AUTH_ARG: marker.span("/* __AUTH_ARG__ */ "),
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			SLUG: marker.token,
		},
	}),
	"trpc/routes/elysia/trpc.ts": defineRecipe("api/trpc/routes/elysia/trpc.ts", {
		markers: {
			AUTH_ARG: marker.span("/* __AUTH_ARG__ */ "),
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			SLUG: marker.token,
		},
	}),
	"trpc/routes/express/trpc.ts": defineRecipe(
		"api/trpc/routes/express/trpc.ts",
		{
			markers: {
				AUTH_ARG: marker.span("          /* __AUTH_ARG__ */\n"),
				AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
				HEADERS_FROM_REQUEST: marker.token,
				SLUG: marker.token,
			},
		},
	),
	"trpc/routes/fastify/trpc.ts": defineRecipe(
		"api/trpc/routes/fastify/trpc.ts",
		{
			markers: {
				AUTH_ARG: marker.span("          /* __AUTH_ARG__ */\n"),
				AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
				HEADERS_FROM_REQUEST: marker.token,
				SLUG: marker.token,
			},
		},
	),
	"trpc/routes/hono/trpc.ts": defineRecipe("api/trpc/routes/hono/trpc.ts", {
		markers: {
			AUTH_ARG: marker.span("/* __AUTH_ARG__ */ "),
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			SLUG: marker.token,
		},
	}),
	"trpc/routes/nextjs/route.ts": defineRecipe(
		"api/trpc/routes/nextjs/route.ts",
		{
			markers: {
				AUTH_ARG: marker.span("/* __AUTH_ARG__ */ "),
				AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
				SLUG: marker.token,
			},
		},
	),
	"trpc/routes/react-router/api.trpc.$.ts": defineRecipe(
		"api/trpc/routes/react-router/api.trpc.$.ts",
		{
			markers: {
				CORS_IMPORT: marker.span("// __CORS_IMPORT__\n"),
				CORS_HANDLER: marker.tokens(2),
				AUTH_ARG: marker.span("/* __AUTH_ARG__ */ "),
				AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
				SLUG: marker.token,
			},
		},
	),
	"trpc/routes/tanstack-start/$.ts": defineRecipe(
		"api/trpc/routes/tanstack-start/$.ts",
		{
			markers: {
				CORS_IMPORT: marker.span("// __CORS_IMPORT__\n"),
				CORS_BINDING: marker.token,
				CORS_RETURN: marker.span("  // __CORS_RETURN__\n"),
				CORS_OPTIONS: marker.span("      // __CORS_OPTIONS__\n"),
				AUTH_ARG: marker.span("/* __AUTH_ARG__ */ "),
				AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
				SLUG: marker.token,
			},
		},
	),
	"trpc/rsc/react.tsx": defineRecipe("api/trpc/rsc/react.tsx", {
		markers: {
			API_URL: marker.token,
			CREDENTIAL_FETCH: marker.span("          // __CREDENTIAL_FETCH__\n"),
			ENV_IMPORT: marker.span("// __ENV_IMPORT__\n"),
			SLUG: marker.token,
		},
	}),
	"trpc/rsc/server.ts": defineRecipe("api/trpc/rsc/server.ts", {
		markers: {
			AUTH_ARG: marker.span("/* __AUTH_ARG__ */ "),
			AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
			SLUG: marker.token,
		},
	}),
	"trpc/vite/react.tsx": defineRecipe("api/trpc/vite/react.tsx", {
		markers: {
			API_URL: marker.token,
			CREDENTIAL_FETCH: marker.span("          // __CREDENTIAL_FETCH__\n"),
			ENV_IMPORT: marker.span("// __ENV_IMPORT__\n"),
			SLUG: marker.token,
		},
	}),
	"trpc/web/api-status.tsx": defineRecipe("api/trpc/web/api-status.tsx"),
	"trpc/web/query-client.ts": defineRecipe("api/trpc/web/query-client.ts"),
};
