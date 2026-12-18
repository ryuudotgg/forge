import { normalize, sep } from "node:path";
import { authSendsEmail } from "./auth/plugins";
import { type ForgeConfig, hasAddon } from "./config";
import { databaseEnvVars, resolveDatabaseProvider } from "./data/providers";
import { emailFields } from "./email";
import {
	clientServerUrl,
	standaloneApiOrigin,
	standaloneBackendKey,
} from "./origins";
import {
	authRequiredFields,
	callbackPattern,
	type RequiredEnv,
	redisUrl,
	webUrl,
	workerSecret,
	workosFields,
} from "./required-env";
import { primaryWebAppName } from "./web-apps";

export function moduleEnvFields(
	config: ForgeConfig,
	key: string,
	stage: "local" | "production",
): readonly RequiredEnv[] {
	const standalone = standaloneApiOrigin(config) !== undefined;
	const production = stage === "production";
	switch (key) {
		case standaloneBackendKey:
			return production && hasAddon(config, "redis-cache")
				? [webUrl, redisUrl]
				: [webUrl];

		case "db":
			return config.orm
				? databaseEnvVars(resolveDatabaseProvider(config), config.orm).map(
						({ name, format }) => ({ name, format }),
					)
				: [];

		case "auth":
			return Object.values(authRequiredFields(standalone));

		case "worker":
			return [workerSecret];

		case "email":
			return production && config.emailProvider && authSendsEmail(config)
				? emailFields(config.emailProvider)
				: [];

		case primaryWebAppName(config):
			if (config.authentication === "workos")
				return Object.values(workosFields);

			return production && config.web && standalone
				? [clientServerUrl(config, config.web)]
				: [];

		default:
			return [];
	}
}

function moduleKey(config: ForgeConfig, id: string) {
	if (id === "worker" || id === "email") return id;
	if (id === config.orm) return "db";
	if (id === "better-auth") return "auth";
	if (id === `${config.backend}/base` && standaloneApiOrigin(config))
		return standaloneBackendKey;

	if (id === `${config.web}/base`) return primaryWebAppName(config);
}

function validSqlitePath(value: string) {
	const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(value)?.[1]?.toLowerCase();
	if (scheme !== undefined && scheme !== "file") return true;

	const path = value.replace(/^file:/i, "");
	if (path === ":memory:" || path.startsWith(":memory:?")) return true;

	const normalized = normalize(path);
	return normalized !== ".." && !normalized.startsWith(`..${sep}`);
}

function httpUrl(value: string) {
	const url = URL.canParse(value) ? new URL(value) : undefined;
	return url?.protocol === "http:" || url?.protocol === "https:";
}

function validLocalValue(field: RequiredEnv, value: string | undefined) {
	if (!value) return false;

	switch (field.format) {
		case "secret":
			return value.trim().length >= field.minimum;

		case "trimmed":
			return value.trim().length > 0;

		case "callback-url":
			return URL.canParse(value) && callbackPattern.test(value);

		case "sqlite":
			return validSqlitePath(value);

		case "http-url":
			return httpUrl(value.trim());

		case "web-origin":
			return (
				URL.canParse(value.trim()) &&
				value.split(",").every((part) => !part.trim() || httpUrl(part.trim()))
			);

		case "url":
			return URL.canParse(value.trim());

		default:
			return true;
	}
}

export function missingLocalKeys(
	config: ForgeConfig,
	definitions: readonly string[],
	env: Readonly<Record<string, string | undefined>>,
) {
	const names = definitions
		.flatMap((id) => {
			const key = moduleKey(config, id);
			return key ? moduleEnvFields(config, key, "local") : [];
		})
		.filter((field) => !validLocalValue(field, env[field.name]))
		.map((field) => field.name);

	return new Set(names);
}
