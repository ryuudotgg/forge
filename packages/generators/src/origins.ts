import {
	announcedBackends,
	type ForgeConfig,
	type WebFramework,
} from "./config";
import {
	envSchema,
	httpProtocol,
	type RequiredEnv,
	serverField,
	webUrl,
} from "./required-env";
import type { ResolvedForgeConfig } from "./resolved-config";
import { type WebAppInstance, webAppPlacements } from "./web-apps";

export const standaloneBackendDevPort = 3001;
export const standaloneBackendKey = "server";
export const emailPreviewPort = 3883;

export function webDevPort(framework?: WebFramework): number {
	return framework === "react-router" ? 5173 : 3000;
}

export function standaloneBackendInPlay(
	config: ForgeConfig,
): string | undefined {
	return config.backend === undefined ||
		config.backend === "self" ||
		Object.hasOwn(announcedBackends, config.backend)
		? undefined
		: config.backend;
}

export function standaloneApiOrigin(config: ForgeConfig): string | undefined {
	return standaloneBackendInPlay(config) === undefined
		? undefined
		: `http://localhost:${standaloneBackendDevPort}`;
}

export function webDevOrigin(config: ForgeConfig): string {
	return `http://localhost:${webDevPort(config.web)}`;
}

export function hasSecondaryClients(config: ForgeConfig): boolean {
	return webAppPlacements(config).some((instance) => instance.client === true);
}

export function secondaryClientOrigins(config: ForgeConfig): string[] {
	return webAppPlacements(config)
		.filter((instance) => instance.client === true)
		.map((instance) => `http://localhost:${instance.port}`);
}

export type WebOriginsOwner =
	| {
			readonly kind: "auth-env";
			readonly primary: "WEB_URL" | "APP_ORIGIN";
	  }
	| { readonly kind: "server-env" }
	| { readonly kind: "cors-file" };

export function webOriginsOwner(
	config: ForgeConfig,
): WebOriginsOwner | undefined {
	if (!hasSecondaryClients(config)) return undefined;

	const standalone = standaloneApiOrigin(config) !== undefined;
	if (config.authentication === "better-auth")
		return {
			kind: "auth-env",
			primary: standalone ? "WEB_URL" : "APP_ORIGIN",
		};

	return standalone ? { kind: "server-env" } : { kind: "cors-file" };
}

const originListSource = [
	"function originList(sources: Record<string, string | undefined>) {",
	"  const origins = Object.entries(sources).flatMap(([name, value]) =>",
	'    (value?.split(",") ?? [])',
	"      .map((entry) => entry.trim())",
	'      .filter((entry) => entry !== "")',
	"      .map((entry) => toWebOrigin(name, entry)),",
	"  );",
	"",
	"  return [...new Set(origins)];",
	"}",
	"",
	"function toWebOrigin(name: string, value: string) {",
	"  const url = URL.canParse(value) ? new URL(value) : undefined;",
	`  if (${httpProtocol("url")})`,
	"    return url.origin;",
	"",
	`  throw new Error(\`\${name} holds \${value}, which is not an http or https URL.\`);`,
	"}",
	"",
].join("\n");

type OriginSource = readonly [name: string, expression: string];

function webOriginsDeclaration(
	keyword: "export const" | "const",
	sources: ReadonlyArray<OriginSource>,
): string {
	const entries = sources
		.map(([name, expression]) => `  ${name}: ${expression},\n`)
		.join("");

	return `${keyword} webOrigins = originList({\n${entries}});\n\n${originListSource}`;
}

export function authEnvOrigins(config: ForgeConfig): string {
	const owner = webOriginsOwner(config);
	return owner?.kind === "auth-env"
		? `\n${webOriginsDeclaration("export const", [
				[owner.primary, `env.${owner.primary}`],
				["WEB_URLS", "env.WEB_URLS"],
			])}`
		: "";
}

export function serverEnvOriginValues(config: ResolvedForgeConfig) {
	if (webOriginsOwner(config)?.kind === "auth-env")
		return {
			WEB_URL_SCHEMA: serverField(webUrl),
			WEB_URLS_SCHEMA: "",
			WEB_ORIGINS: `\nexport { webOrigins } from "@${config.slug}/auth/env";\n`,
		};

	const secondary = hasSecondaryClients(config);
	const sources: OriginSource[] = secondary
		? [
				["WEB_URL", "env.WEB_URL"],
				["WEB_URLS", "env.WEB_URLS"],
			]
		: [["WEB_URL", "env.WEB_URL"]];

	return {
		WEB_URL_SCHEMA: serverField(webUrl),
		WEB_URLS_SCHEMA: secondary ? "    WEB_URLS: z.string().optional(),\n" : "",
		WEB_ORIGINS: `\n${webOriginsDeclaration("export const", sources)}`,
	};
}

export function selfHostedOriginsSource(config: ResolvedForgeConfig): string {
	return webOriginsOwner(config)?.kind === "auth-env"
		? `import { webOrigins } from "@${config.slug}/auth/env";`
		: webOriginsDeclaration("const", [
				["WEB_URLS", "process.env.WEB_URLS"],
			]).trimEnd();
}

const trpcStreamingHeaders = [
	"Content-Type",
	"Authorization",
	"x-trpc-source",
	"trpc-accept",
];

export function corsAllowedHeaders(
	config: ForgeConfig,
	indent: string,
): string {
	if (config.rpc === "trpc")
		return `[\n${trpcStreamingHeaders.map((header) => `${indent}  "${header}",\n`).join("")}${indent}]`;

	return `["Content-Type", "Authorization", "${config.rpc === "orpc" ? "x-csrf-token" : "x-trpc-source"}"]`;
}

export function appOrigin(config: ForgeConfig): string {
	return standaloneApiOrigin(config) ?? webDevOrigin(config);
}

function clientApiOrigin(
	config: ForgeConfig,
	instance: WebAppInstance,
): string | undefined {
	if (instance.client === true) return appOrigin(config);
	return instance.primary ? standaloneApiOrigin(config) : undefined;
}

export function clientServerUrl(
	config: ForgeConfig,
	framework: WebFramework,
): RequiredEnv {
	return {
		name: framework === "nextjs" ? "NEXT_PUBLIC_SERVER_URL" : "VITE_SERVER_URL",
		format: config.authentication === "better-auth" ? "http-url" : "url",
	};
}

export function viteServerEnvMarkers(
	config: ForgeConfig,
	instance: WebAppInstance,
) {
	const origin = clientApiOrigin(config, instance);
	const field = clientServerUrl(config, instance.framework);
	return {
		SERVER_ENV:
			origin === undefined
				? "  client: {},\n"
				: `  client: {\n    ${field.name}:\n      import.meta.env?.PROD || processEnv.NODE_ENV === "production"\n        ? ${envSchema(field)}\n        : ${envSchema(field)}.default("${origin}"),\n  },\n`,
	};
}

export function nextServerEnvMarkers(
	config: ForgeConfig,
	instance: WebAppInstance,
) {
	const origin = clientApiOrigin(config, instance);
	const field = clientServerUrl(config, instance.framework);
	return {
		SERVER_ENV:
			origin === undefined
				? ""
				: `  client: {\n    ${field.name}:\n      process.env.NODE_ENV === "production"\n        ? ${envSchema(field)}\n        : ${envSchema(field)}.default("${origin}"),\n  },\n`,
		SERVER_RUNTIME:
			origin === undefined
				? "  experimental__runtimeEnv: process.env,\n"
				: `  experimental__runtimeEnv: {\n    ${field.name}: process.env.${field.name},\n    NODE_ENV: process.env.NODE_ENV,\n  },\n`,
	};
}
