import {
	defineAddon,
	derivedTextFile,
	leafTextFile,
	type PlannedProject,
	projectTarget,
	Refusal,
	surfaceScripts,
} from "@ryuugg/core";
import { Effect } from "effect";
import { authSendsEmail } from "../auth/plugins";
import { hasAddon } from "../config";
import { databaseEnvVars, resolveDatabaseProvider } from "../data/providers";
import { emailFields } from "../email";
import {
	clientServerUrl,
	standaloneApiOrigin,
	standaloneBackendKey,
} from "../origins";
import { ormRecipes } from "../orm/templates";
import { catalogued } from "../registry/types";
import {
	authRequiredFields,
	callbackUrl,
	httpProtocol,
	type RequiredEnv,
	redisUrl,
	redisValidation,
	webUrl,
	workerSecret,
	workosFields,
} from "../required-env";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { primaryWebAppName } from "../web-apps";
import { optionalAddonIssue } from "./availability";
import { toolingRecipes } from "./templates";

export function productionFields(
	config: ResolvedForgeConfig,
	project: PlannedProject,
) {
	const modules: Record<string, ReadonlyArray<RequiredEnv>> = {};
	const standalone = standaloneApiOrigin(config) !== undefined;
	for (const { key } of project.modules) {
		switch (key) {
			case standaloneBackendKey:
				modules[key] = hasAddon(config, "redis-cache")
					? [webUrl, redisUrl]
					: [webUrl];
				break;

			case "db":
				if (config.orm !== undefined)
					modules[key] = databaseEnvVars(
						resolveDatabaseProvider(config),
						config.orm,
					).map(({ name, format }) => ({ name, format }));

				break;

			case "auth":
				modules[key] = Object.values(authRequiredFields(standalone));
				break;

			case "worker":
				modules[key] = [workerSecret];
				break;

			case "email":
				if (config.emailProvider !== undefined && authSendsEmail(config))
					modules[key] = emailFields(config.emailProvider);

				break;

			case primaryWebAppName(config):
				if (config.authentication === "workos")
					modules[key] = Object.values(workosFields);
				else if (config.web !== undefined && standalone)
					modules[key] = [clientServerUrl(config, config.web)];

				break;
		}
	}

	return modules;
}

const productionCheck = defineAddon<ResolvedForgeConfig, "production-check">({
	id: "production-check",
	name: "Production Check",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "production-check"),
	contribute: ({ config }) => {
		const message = optionalAddonIssue("production-check", config);
		if (message !== undefined) throw new Refusal({ message });

		const script = templates.render(toolingRecipes["check-production.mjs"], {
			CALLBACK_URL:
				config.authentication === "workos"
					? `\n    case "callback-url":\n      return (\n        ${callbackUrl()}\n      );\n`
					: "",
			REDIS_URL: hasAddon(config, "redis-cache")
				? `\n    case "redis-url":\n      ${redisValidation("      ")}\n`
				: "",
			HTTP_PROTOCOL: httpProtocol("url"),
			SQLITE_PATH: templates.render(ormRecipes["sqlite-path"], {
				ROOT: 'resolve(import.meta.dirname, "..")',
				OUTSIDE: "    return true;",
				INSIDE: "  return false;",
			}),
		});

		return [
			surfaceScripts(projectTarget(), "rootPackageJson", {
				"check:production": "node scripts/check-production.mjs",
			}),
			leafTextFile(projectTarget(), "scripts/check-production.mjs", script),
			derivedTextFile("scripts/production-env.json", (project) =>
				Effect.succeed(
					`${JSON.stringify(productionFields(config, project), null, 2)}\n`,
				),
			),
		];
	},
});

export default catalogued(productionCheck, {
	description:
		"Check required settings in the process environment for one Next.js or TanStack Router app with Hono, or self-hosted Next.js, with an optional worker.",
	keywords: ["environment", "production", "tooling"],
	summary: "Check required production settings offline.",
});
