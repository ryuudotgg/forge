import {
	type AuthMethod,
	type AuthPlugin,
	authMethods,
	authPlugins,
	type ForgeConfig,
	mobileFrameworks,
	type WebFramework,
	webFrameworks,
} from "../config";

interface StandaloneSupport {
	readonly name: string;
	readonly webClients: ReadonlyArray<WebFramework>;
	readonly authMethods: ReadonlyArray<AuthMethod>;
	readonly authPlugins: ReadonlyArray<AuthPlugin>;
}

export const elysiaHost = {
	id: "elysia",
	name: "Elysia",
} as const;

const restrictions = new Map<string, StandaloneSupport>([
	[
		elysiaHost.id,
		{
			name: elysiaHost.name,
			webClients: ["nextjs", "tanstack-router"],
			authMethods: ["email-password"],
			authPlugins: [],
		},
	],
]);

export function backendSupport(
	config: ForgeConfig,
): StandaloneSupport | undefined {
	return config.backend === undefined
		? undefined
		: restrictions.get(config.backend);
}

export function backendIssue(config: ForgeConfig) {
	const support = backendSupport(config);
	if (!support) return;

	const { name } = support;
	if (config.runtime !== undefined && config.runtime !== "Node.js")
		return `${name} requires Node.js.`;

	if (config.mobile !== undefined)
		return `${name} does not support ${mobileFrameworks.label(config.mobile)} clients yet.`;

	const clients = [
		config.web,
		...(config.webApps ?? [])
			.filter((app) => app.client)
			.map((app) => app.framework),
	];

	for (const client of clients)
		if (client !== undefined && !support.webClients.includes(client))
			return `${name} does not support ${webFrameworks.label(client)} clients yet.`;

	const method = config.authMethods?.find(
		(id) => !support.authMethods.includes(id),
	);
	if (method !== undefined)
		return `${name} does not support ${authMethods.label(method)} yet.`;

	const plugin = config.authPlugins?.find(
		(id) => !support.authPlugins.includes(id),
	);
	if (plugin !== undefined)
		return `${name} does not support the ${authPlugins.label(plugin)} plugin yet.`;
}
