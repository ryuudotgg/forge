import { formatSchemaError, GITIGNORED_MODULE_DIRS } from "@ryuugg/core";
import { Schema } from "effect";
import { type ForgeConfig, type WebFramework, webFrameworks } from "./config";
import {
	emailPreviewPort,
	standaloneApiOrigin,
	standaloneBackendDevPort,
	webDevPort,
} from "./origins";
import type { ResolvedForgeConfig } from "./resolved-config";

export interface WebAppConfig {
	readonly name: string;
	readonly framework: WebFramework;
	readonly client?: boolean;
	readonly port?: number;
}

const appName = /^[a-z][a-z0-9-]*$/;

export const reservedWebAppNames = [
	"server",
	"mobile",
	"desktop",
	"worker",
	"auth",
	"db",
	"ui",
	"trpc",
	"orpc",
	"email",
	"shared",
	"tsconfig",
	"github",
	...GITIGNORED_MODULE_DIRS.filter((name) => appName.test(name)),
] as const;

const reservedNames = new Set<string>(reservedWebAppNames);
export function webAppNameRuleIssue(name: string): string | undefined {
	if (name === "") return "Give this web app a name.";

	if (!appName.test(name))
		return `${name} isn't a valid web app name. Start with a lowercase letter and use only lowercase letters, numbers and hyphens.`;

	if (reservedNames.has(name))
		return `${name} is reserved. Pick another name for this web app.`;
}

export const webAppNameSchema = Schema.String.check(
	Schema.makeFilter(webAppNameRuleIssue, {
		toJsonSchema: () => ({
			pattern: `^(?!(?:${reservedWebAppNames.join("|")})$)[a-z][a-z0-9-]*$`,
		}),
	}),
);

const portMessage = "A web app port must be a whole number from 1 to 65535.";

export const webAppsSchema = Schema.Array(
	Schema.Struct({
		name: webAppNameSchema,
		framework: Schema.Literals(webFrameworks.ids),
		client: Schema.optionalKey(Schema.Boolean),
		port: Schema.optionalKey(
			Schema.Number.check(
				Schema.isInt({ message: portMessage }),
				Schema.isBetween(
					{ minimum: 1, maximum: 65535 },
					{ message: portMessage },
				),
			),
		),
	}),
).check(
	Schema.makeFilter((apps) => {
		const nameIssue = webAppNamesIssue({ webApps: apps });
		if (nameIssue !== undefined) return nameIssue;

		const portOwners = new Map<number, string>();
		for (const app of apps) {
			if (app.port === undefined) continue;

			const owner = portOwners.get(app.port);
			if (owner !== undefined)
				return `${owner} and ${app.name} both use port ${app.port}.`;

			portOwners.set(app.port, app.name);
		}
	}),
);

export function webAppsIssueMessage(error: Schema.SchemaError): string {
	return formatSchemaError(error)
		.map((issue) => issue.message)
		.join(" ");
}

export interface WebAppInstance {
	readonly key: string;
	readonly root: string;
	readonly packageName: string;
	readonly framework: WebFramework;
	readonly port: number;
	readonly primary: boolean;
	readonly client?: boolean;
	readonly role?: "primary";
}

export function primaryWebAppName(config: ForgeConfig): string {
	return config.webName ?? "web";
}

export function webAppNamesIssue(config: ForgeConfig): string | undefined {
	const primaryName =
		config.web === undefined ? undefined : primaryWebAppName(config);

	const names = new Set<string>();
	for (const app of config.webApps ?? []) {
		if (app.name === primaryName)
			return `${app.name} names both the primary web app and a secondary one.`;

		if (names.has(app.name))
			return `${app.name} is used by more than one web app.`;

		names.add(app.name);
	}
}

export type WebAppPlacement = Omit<WebAppInstance, "packageName">;

export function webAppPlacements(config: ForgeConfig): WebAppPlacement[] {
	if (config.web === undefined) return [];

	const primaryName = primaryWebAppName(config);
	const secondaryApps = config.webApps ?? [];
	const primaryPort = webDevPort(config.web);
	const placements: WebAppPlacement[] = [
		{
			key: primaryName,
			root: `apps/${primaryName}`,
			framework: config.web,
			port: primaryPort,
			primary: true,
			...(secondaryApps.length === 0 ? {} : { role: "primary" as const }),
		},
	];

	let positionalPort = primaryPort;
	for (const app of secondaryApps) {
		positionalPort += 1;
		if (positionalPort === standaloneBackendDevPort) positionalPort += 1;

		placements.push({
			key: app.name,
			root: `apps/${app.name}`,
			framework: app.framework,
			port: app.port ?? positionalPort,
			primary: false,
			...(app.client === true ? { client: true } : {}),
		});
	}

	return placements;
}

export function webAppInstances(config: ResolvedForgeConfig): WebAppInstance[] {
	return webAppPlacements(config).map(({ key, root, ...placement }) => ({
		key,
		root,
		packageName: `@${config.slug}/${key}`,
		...placement,
	}));
}

export function withWebAppPorts(config: ForgeConfig): ForgeConfig {
	const secondaryApps = config.webApps ?? [];
	if (config.web === undefined || secondaryApps.length === 0) return config;

	const ports = webAppPlacements(config)
		.filter((instance) => !instance.primary)
		.map((instance) => instance.port);

	return {
		...config,
		webApps: secondaryApps.map((app, index) => ({
			...app,
			port: ports[index] ?? app.port,
		})),
	};
}

const highestPort = 65535;
export function addWebAppConfig(
	config: ForgeConfig,
	app: WebAppConfig,
): ForgeConfig {
	const stamped = withWebAppPorts(config);
	const usedPorts = new Set([
		standaloneBackendDevPort,
		emailPreviewPort,
		...webAppPlacements(stamped).map((placement) => placement.port),
	]);

	let port = webDevPort(config.web) + 1;
	while (usedPorts.has(port)) port += 1;

	if (port > highestPort)
		throw new Error(`Web App Port Unavailable: ${app.name}`);

	return {
		...stamped,
		webApps: [...(stamped.webApps ?? []), { ...app, port }],
	};
}

export function removeWebAppConfig(
	config: ForgeConfig,
	name: string,
): ForgeConfig {
	const stamped = withWebAppPorts(config);
	return {
		...stamped,
		webApps: (stamped.webApps ?? []).filter((app) => app.name !== name),
	};
}

export function webAppPortIssue(config: ForgeConfig): string | undefined {
	const owners = new Map<number, string>(
		config.emailProvider === undefined
			? []
			: [[emailPreviewPort, "the email preview"]],
	);

	for (const instance of webAppPlacements(config)) {
		if (
			instance.port === standaloneBackendDevPort &&
			standaloneApiOrigin(config) !== undefined
		)
			return `${instance.key} can't use port ${standaloneBackendDevPort}, which the API server uses.`;

		const owner = owners.get(instance.port);
		if (owner !== undefined)
			return `${owner} and ${instance.key} both use port ${instance.port}.`;

		owners.set(instance.port, instance.key);
	}
}

export function webAppRenderConfig(
	config: ResolvedForgeConfig,
	instance: WebAppPlacement,
): ResolvedForgeConfig {
	return instance.primary
		? config
		: {
				...config,
				backend: instance.client === true ? config.backend : undefined,
				rpc: instance.client === true ? config.rpc : undefined,
				authentication:
					instance.client === true ? config.authentication : undefined,
				orm: undefined,
			};
}
