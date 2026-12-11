import {
	ensuredModuleTarget,
	leafTextFile,
	projectTarget,
	surfaceLines,
} from "@ryuugg/core";
import { apiRecipes } from "./api/templates";
import type { ForgeConfig, WebFramework } from "./config";
import { envFileLine } from "./data/providers";
import {
	hasSecondaryClients,
	secondaryClientOrigins,
	selfHostedOriginsSource,
	webDevOrigin,
} from "./origins";
import type { ResolvedForgeConfig } from "./resolved-config";
import { templates } from "./template";
import { type WebAppInstance, webAppPlacements } from "./web-apps";

export function viteCorsValues(config: ForgeConfig, instance: WebAppInstance) {
	const cors =
		instance.primary &&
		(config.backend === undefined || config.backend === "self") &&
		hasSecondaryClients(config);

	return { DEV_SERVER_CORS: cors ? "  server: { cors: false },\n" : "" };
}

export function selfHostedCorsContributions(
	config: ResolvedForgeConfig,
	instance: WebAppInstance,
) {
	if (
		!instance.primary ||
		(config.backend !== undefined && config.backend !== "self") ||
		!hasSecondaryClients(config)
	)
		return [];

	const serverUrlLines = [
		...new Set(
			webAppPlacements(config)
				.filter((client) => client.client === true)
				.map((client) => serverUrlVariables[client.framework]),
		),
	].map((name) => envFileLine(name, webDevOrigin(config)));

	const clientLines =
		config.authentication === "better-auth"
			? serverUrlLines
			: [
					envFileLine("WEB_URLS", secondaryClientOrigins(config).join(",")),
					...serverUrlLines,
				];

	return [
		leafTextFile(
			ensuredModuleTarget(instance.key),
			selfHostedCorsPaths[instance.framework],
			templates.render(apiRecipes["client-cors.ts"], {
				WEB_ORIGINS: selfHostedOriginsSource(config),
			}),
		),
		surfaceLines(projectTarget(), "rootEnv", clientLines, {
			section: "Web clients",
		}),
		surfaceLines(projectTarget(), "rootEnvExample", clientLines, {
			section: "Web clients",
		}),
	];
}

const serverUrlVariables: Readonly<Record<WebFramework, string>> = {
	nextjs: "NEXT_PUBLIC_SERVER_URL",
	"react-router": "VITE_SERVER_URL",
	"tanstack-router": "VITE_SERVER_URL",
	"tanstack-start": "VITE_SERVER_URL",
};

const selfHostedCorsPaths: Readonly<Record<WebFramework, string>> = {
	nextjs: "lib/api-cors.ts",
	"react-router": "app/lib/api-cors.ts",
	"tanstack-router": "src/lib/api-cors.ts",
	"tanstack-start": "src/lib/api-cors.ts",
};

const corsImports: Readonly<Record<string, string>> = {
	"react-router": 'import { preflight, withCors } from "../lib/api-cors";\n',
	"tanstack-start":
		'import { preflight, withCors } from "../../../lib/api-cors";\n',
};

export function corsRouteValues(config: ForgeConfig, framework: string) {
	const cors =
		(config.backend === undefined || config.backend === "self") &&
		hasSecondaryClients(config);

	return {
		CORS_IMPORT: cors ? (corsImports[framework] ?? "") : "",
		CORS_HANDLER: cors
			? '\n  args.request.method === "OPTIONS"\n    ? preflight(args.request)\n    : withCors(args.request, handler(args))'
			: " handler(args)",
		CORS_PREFLIGHT: cors
			? '  if (request.method === "OPTIONS") return preflight(request);\n'
			: "",
		CORS_OPEN: cors ? "withCors(request, " : "",
		CORS_CLOSE: cors ? ")" : "",
		CORS_BINDING: cors ? "const response = " : "return ",
		CORS_RETURN: cors ? "\n  return withCors(request, response);\n" : "",
		CORS_OPTIONS: cors
			? "      OPTIONS: ({ request }: { readonly request: Request }) =>\n        preflight(request),\n"
			: "",
	};
}
