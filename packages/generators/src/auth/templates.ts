import { defineRecipe, marker } from "@ryuugg/core";

export const authRecipes = {
	"workos/env.ts": defineRecipe("auth/workos/env.ts", {
		markers: {
			CLIENT_ID: marker.span("__CLIENT_ID__,"),
			COOKIE_PASSWORD: marker.span("__COOKIE_PASSWORD__,"),
			REDIRECT_URI: marker.span("__REDIRECT_URI__,"),
		},
	}),
	"workos/proxy.ts": defineRecipe("auth/workos/proxy.ts"),
	"workos/app/sign-in/route.ts": defineRecipe(
		"auth/workos/app/sign-in/route.ts",
	),
	"workos/app/callback/route.ts": defineRecipe(
		"auth/workos/app/callback/route.ts",
	),
	"workos/app/account/page.tsx": defineRecipe(
		"auth/workos/app/account/page.tsx",
	),
	"better-auth/expo/auth-client.ts": defineRecipe(
		"auth/better-auth/expo/auth-client.ts",
		{
			markers: {
				CLIENT_PLUGINS: marker.span("    // __CLIENT_PLUGINS__\n"),
				CLIENT_PLUGIN_IMPORTS: marker.span("// __CLIENT_PLUGIN_IMPORTS__\n"),
				SCHEME: marker.token,
				SLUG: marker.token,
			},
		},
	),
	"better-auth/packages/auth/env.ts": defineRecipe(
		"auth/better-auth/packages/auth/env.ts",
		{
			markers: {
				APP_ORIGIN_SCHEMA: marker.span("__APP_ORIGIN_SCHEMA__,"),
				AUTH_SECRET_SCHEMA: marker.span("__AUTH_SECRET_SCHEMA__,"),
				PLUGIN_RUNTIME: marker.span("\n    __PLUGIN_RUNTIME__\n"),
				PLUGIN_SCHEMA: marker.span("\n    __PLUGIN_SCHEMA__\n"),
				SLUG: marker.token,
				SOCIAL_RUNTIME: marker.span("\n    // __SOCIAL_RUNTIME__\n"),
				SOCIAL_SCHEMA: marker.span("\n    // __SOCIAL_SCHEMA__\n"),
				WEB_ORIGINS: marker.span("\n__WEB_ORIGINS__\n"),
				WEB_URL_RUNTIME: marker.span("    // __WEB_URL_RUNTIME__\n"),
				WEB_URL_SCHEMA: marker.span("    // __WEB_URL_SCHEMA__\n"),
			},
		},
	),
	"better-auth/packages/auth/src/background.ts": defineRecipe(
		"auth/better-auth/packages/auth/src/background.ts",
	),
	"better-auth/packages/auth/src/client-address.ts": defineRecipe(
		"auth/better-auth/packages/auth/src/client-address.ts",
		{ markers: { SLUG: marker.token } },
	),
	// One call shape overflows the formatter's line budget, so the whole declaration is the marker.
	"better-auth/packages/auth/src/client.ts": defineRecipe(
		"auth/better-auth/packages/auth/src/client.ts",
		{
			markers: {
				CLIENT_ENV_TYPES: marker.span("// __CLIENT_ENV_TYPES__\n"),
				CLIENT_OPTIONS: marker.span(
					"export const authClient: ReturnType<typeof createAuthClient> =\n  createAuthClient(__CLIENT_OPTIONS__);\n",
				),
				CLIENT_PLUGIN_IMPORTS: marker.span("// __CLIENT_PLUGIN_IMPORTS__\n"),
			},
		},
	),
	"better-auth/packages/auth/src/index.drizzle.ts": defineRecipe(
		"auth/better-auth/packages/auth/src/index.drizzle.ts",
		{
			markers: {
				ADAPTER_MODELS: marker.span("__ADAPTER_MODELS__\n"),
				ADAPTER_SCHEMA_IMPORT: marker.span("__ADAPTER_SCHEMA_IMPORT__\n"),
				APP_NAME: marker.token,
				AUTH_ENV_NAMES: marker.token,
				DATABASE_HOOKS: marker.span("  // __DATABASE_HOOKS__\n\n"),
				DB_HELPER_IMPORT: marker.span("__DB_HELPER_IMPORT__\n"),
				DRIZZLE_PROVIDER: marker.token,
				EMAIL_PASSWORD: marker.span("  // __EMAIL_PASSWORD__\n"),
				HOOKS: marker.span("  // __HOOKS__\n\n"),
				PLUGINS: marker.span("  // __PLUGINS__\n\n"),
				PLUGIN_CONSTANTS: marker.span("__PLUGIN_CONSTANTS__\n"),
				PLUGIN_IMPORTS: marker.span("// __PLUGIN_IMPORTS__\n"),
				RELATIVE_PLUGIN_IMPORTS: marker.span("__RELATIVE_PLUGIN_IMPORTS__\n"),
				SCOPED_PLUGIN_IMPORTS: marker.span("__SCOPED_PLUGIN_IMPORTS__\n"),
				SLUG: marker.tokens(4),
				SOCIAL_DECLARATION: marker.span("// __SOCIAL_DECLARATION__\n"),
				SOCIAL_FUNCTION: marker.span("// __SOCIAL_FUNCTION__\n\n"),
				SOCIAL_OPTION: marker.span("  // __SOCIAL_OPTION__\n\n"),
				TRUSTED_ORIGINS: marker.span("  // __TRUSTED_ORIGINS__\n"),
			},
		},
	),
	"better-auth/packages/auth/src/index.prisma.ts": defineRecipe(
		"auth/better-auth/packages/auth/src/index.prisma.ts",
		{
			markers: {
				APP_NAME: marker.token,
				AUTH_ENV_NAMES: marker.token,
				DATASOURCE_PROVIDER: marker.token,
				EMAIL_PASSWORD: marker.span("  // __EMAIL_PASSWORD__\n"),
				HOOKS: marker.span("  // __HOOKS__\n\n"),
				PLUGINS: marker.span("  // __PLUGINS__\n\n"),
				PLUGIN_CONSTANTS: marker.span("__PLUGIN_CONSTANTS__\n"),
				PLUGIN_IMPORTS: marker.span("// __PLUGIN_IMPORTS__\n"),
				RELATIVE_PLUGIN_IMPORTS: marker.span("__RELATIVE_PLUGIN_IMPORTS__\n"),
				SCOPED_PLUGIN_IMPORTS: marker.span("__SCOPED_PLUGIN_IMPORTS__\n"),
				SLUG: marker.tokens(4),
				SOCIAL_DECLARATION: marker.span("// __SOCIAL_DECLARATION__\n"),
				SOCIAL_FUNCTION: marker.span("// __SOCIAL_FUNCTION__\n\n"),
				SOCIAL_OPTION: marker.span("  // __SOCIAL_OPTION__\n\n"),
				TRUSTED_ORIGINS: marker.span("  // __TRUSTED_ORIGINS__\n"),
			},
		},
	),
	"better-auth/packages/auth/src/passkey.ts": defineRecipe(
		"auth/better-auth/packages/auth/src/passkey.ts",
		{
			markers: {
				APP_NAME: marker.token,
				AUTH_ENV_NAMES: marker.token,
				PASSKEY_ALLOWED_ORIGINS: marker.token,
				PASSKEY_ORIGIN: marker.token,
				PASSKEY_RP_ID: marker.token,
			},
		},
	),
	"better-auth/packages/auth/src/polar.ts": defineRecipe(
		"auth/better-auth/packages/auth/src/polar.ts",
	),
	"better-auth/routes/elysia/auth.ts": defineRecipe(
		"auth/better-auth/routes/elysia/auth.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"better-auth/routes/express/auth.ts": defineRecipe(
		"auth/better-auth/routes/express/auth.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"better-auth/routes/fastify/auth.ts": defineRecipe(
		"auth/better-auth/routes/fastify/auth.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"better-auth/routes/hono/auth.ts": defineRecipe(
		"auth/better-auth/routes/hono/auth.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"better-auth/routes/nextjs/route.ts": defineRecipe(
		"auth/better-auth/routes/nextjs/route.ts",
		{ markers: { SLUG: marker.tokens(2) } },
	),
	"better-auth/routes/react-router/api.auth.$.ts": defineRecipe(
		"auth/better-auth/routes/react-router/api.auth.$.ts",
		{
			markers: {
				CORS_IMPORT: marker.span("// __CORS_IMPORT__\n"),
				CORS_PREFLIGHT: marker.span("  // __CORS_PREFLIGHT__\n", 2),
				CORS_OPEN: marker.tokens(2),
				CORS_CLOSE: marker.tokens(2),
				SLUG: marker.token,
			},
		},
	),
	"better-auth/routes/tanstack-start/$.ts": defineRecipe(
		"auth/better-auth/routes/tanstack-start/$.ts",
		{
			markers: {
				CORS_IMPORT: marker.span("// __CORS_IMPORT__\n"),
				CORS_OPEN: marker.token,
				CORS_CLOSE: marker.token,
				CORS_OPTIONS: marker.span("      // __CORS_OPTIONS__\n"),
				SLUG: marker.tokens(2),
			},
		},
	),
	"better-auth/web/accept-invitation.tsx": defineRecipe(
		"auth/better-auth/web/accept-invitation.tsx",
		{ markers: { PAGE_HEAD: marker.span("__PAGE_HEAD__\n") } },
	),
	"better-auth/web/heads/nextjs.tsx": defineRecipe(
		"auth/better-auth/web/heads/nextjs.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/heads/react-router.tsx": defineRecipe(
		"auth/better-auth/web/heads/react-router.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/heads/tanstack.tsx": defineRecipe(
		"auth/better-auth/web/heads/tanstack.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/sign-in/apple.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/apple.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/sign-in/controls.plain.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/controls.plain.tsx",
	),
	"better-auth/web/sign-in/controls.ui.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/controls.ui.tsx",
		{ markers: { SLUG: marker.tokens(3) } },
	),
	"better-auth/web/sign-in/email-otp.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/email-otp.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/sign-in/email-password.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/email-password.tsx",
		{
			markers: {
				SIGN_IN_RESULT: marker.token,
				SLUG: marker.token,
				TWO_FACTOR_BRANCH: marker.span("__TWO_FACTOR_BRANCH__\n"),
				TWO_FACTOR_IMPORT: marker.span("__TWO_FACTOR_IMPORT__\n"),
				TWO_FACTOR_STATE: marker.span("__TWO_FACTOR_STATE__\n"),
				TWO_FACTOR_STEP: marker.span("__TWO_FACTOR_STEP__\n"),
			},
		},
	),
	"better-auth/web/sign-in/google.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/google.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/sign-in/magic-link.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/magic-link.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/sign-in/passkey.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/passkey.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/sign-in/routes/nextjs.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/routes/nextjs.tsx",
	),
	"better-auth/web/sign-in/routes/react-router.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/routes/react-router.tsx",
	),
	"better-auth/web/sign-in/routes/tanstack.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/routes/tanstack.tsx",
	),
	"better-auth/web/sign-in/sign-in.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/sign-in.tsx",
		{
			markers: {
				IMPORTS: marker.span("__IMPORTS__\n"),
				METHODS: marker.token,
				SIGNED_IN: marker.token,
				SLUG: marker.token,
			},
		},
	),
	"better-auth/web/sign-in/signed-in.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/signed-in.tsx",
		{ markers: { SLUG: marker.token } },
	),
	"better-auth/web/sign-in/two-factor.tsx": defineRecipe(
		"auth/better-auth/web/sign-in/two-factor.tsx",
		{ markers: { SLUG: marker.token } },
	),
};
