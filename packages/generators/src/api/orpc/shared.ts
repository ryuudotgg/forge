import type { ResolvedForgeConfig } from "../../resolved-config";
import { templates } from "../../template";
import { apiRecipes } from "../templates";

function orpcTemplateVars(config: ResolvedForgeConfig) {
	const slug = config.slug;
	const usesDb = config.orm !== undefined;
	const usesAuth = config.authentication === "better-auth";
	return {
		SLUG: slug,
		DB_IMPORT: usesDb ? `import { db } from "@${slug}/db/client";\n` : "",
		DB_CTX_VALUE: usesDb ? "db, " : "",
		AUTH_IMPORT: usesAuth ? `import { auth } from "@${slug}/auth";\n` : "",
		SESSION_TYPE: usesAuth
			? "Awaited<ReturnType<typeof auth.api.getSession>>"
			: "{ user: { id: string; email: string } } | null",
		SESSION_RESOLVE: usesAuth
			? "function resolveSession(headers: Headers): Promise<Session> {\n  return auth.api.getSession({ headers });\n}"
			: "async function resolveSession(_headers: Headers): Promise<Session> {\n  return null;\n}",
		ME_PROCEDURE: usesAuth
			? "  me: protectedProcedure.handler(({ context }) => ({ id: context.user.id })),\n"
			: "",
		PROTECTED_IMPORT: usesAuth ? "protectedProcedure, " : "",
	};
}

export type OrpcPackageModule = "index" | "orpc" | "router";

export function renderOrpcTemplate(
	config: ResolvedForgeConfig,
	path:
		| "rsc/server.ts"
		| "request/client.tanstack-start.ts"
		| `packages/orpc/src/${OrpcPackageModule}.ts`,
): string {
	return templates.render(apiRecipes[`orpc/${path}`], orpcTemplateVars(config));
}
