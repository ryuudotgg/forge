import { compareCliVersions } from "@ryuugg/core";
import { authUsesEmail } from "../auth/methods";
import { workosAddonIssue } from "../auth/workos";
import {
	authenticationProviders,
	databases,
	type ForgeConfig,
	hasAddon,
	type OptionalAddon,
	optionalAddons,
	orms,
	withAddon,
} from "../config";
import { resolveDatabaseProvider } from "../data/providers";
import { nodeBookwormSlimDigests, wranglerMinimumNode } from "../versions";
import { deploymentTarget, isDeploymentProvider } from "./deploy-targets";

const listAnd = new Intl.ListFormat("en", { type: "conjunction" });

function singleHonoIssue(
	addon: "docker-api" | "cloudflare-api",
	config: ForgeConfig,
) {
	if (config.packageManager !== undefined && config.packageManager !== "pnpm")
		return `${addon} needs pnpm. You selected ${config.packageManager}.`;

	if (
		config.backend !== "hono" ||
		(addon === "cloudflare-api" &&
			config.runtime !== undefined &&
			config.runtime !== "Node.js")
	)
		return `${addon} needs a standalone Hono API with Node.js for local development.`;

	if (config.web !== "tanstack-router")
		return `${addon} needs a TanStack Router web app.`;

	const extra = config.webApps?.[0]?.name ?? config.mobile ?? config.desktop;
	if (extra !== undefined)
		return `${addon} supports one web app. Remove ${extra}.`;

	const incompatible =
		config.rpc ??
		config.emailProvider ??
		(hasAddon(config, "worker") ? "worker" : undefined);

	if (incompatible !== undefined)
		return `${addon} can't run with ${incompatible}. Choose one or the other.`;
}

function supportsDockerApi(config: ForgeConfig) {
	if (
		singleHonoIssue("docker-api", config) !== undefined ||
		config.databaseProvider !== undefined ||
		authUsesEmail(config)
	)
		return false;

	if (config.authentication === undefined)
		return config.database === undefined && config.orm === undefined;

	return (
		config.authentication === "better-auth" &&
		config.database === "postgresql" &&
		config.orm === "drizzle"
	);
}

function supportsProductionCheck(config: ForgeConfig) {
	if (
		config.mobile !== undefined ||
		config.desktop !== undefined ||
		config.webApps?.length
	)
		return false;

	if (config.backend === "hono")
		return config.web === "nextjs" || config.web === "tanstack-router";

	return (
		config.web === "nextjs" &&
		(config.backend === "self" || config.backend === undefined)
	);
}

export function dockerApiImage(version: string | undefined) {
	const digest = version && nodeBookwormSlimDigests.get(version);
	if (digest)
		return { image: `node:${version}-bookworm-slim@sha256:${digest}` };

	const supported = new Intl.ListFormat("en", { type: "disjunction" });
	return {
		issue: `docker-api needs a pinned Node image. Use Node ${supported.format(nodeBookwormSlimDigests.keys())} or remove docker-api.`,
	};
}

export function localServiceNames(config: ForgeConfig) {
	const services: Array<"postgres" | "redis"> = [];
	if (
		(config.database !== undefined || config.orm !== undefined) &&
		config.databaseProvider === undefined &&
		resolveDatabaseProvider(config).dialect === "postgresql"
	)
		services.push("postgres");

	if (hasAddon(config, "redis-cache")) services.push("redis");

	return services;
}

const dockerProviders: ReadonlySet<OptionalAddon> = new Set([
	"fly-api",
	"railway-api",
]);

export function offeredAddons(config: ForgeConfig, node?: string) {
	const candidates: Partial<Record<OptionalAddon, ForgeConfig>> = {
		"local-services":
			optionalAddonIssue("redis-cache", config) === undefined
				? withAddon(config, "redis-cache")
				: config,
	};

	const docker = withAddon(config, "docker-api");
	for (const id of dockerProviders) candidates[id] = docker;

	const provider = optionalAddons.ids.find(
		(id) =>
			isDeploymentProvider(id) &&
			optionalAddonIssue(id, candidates[id] ?? config, node) === undefined,
	);
	if (provider)
		candidates["github-deploy"] = withAddon(
			withAddon(config, provider),
			"github-ci",
		);

	return optionalAddons.ids.filter(
		(id) =>
			optionalAddonIssue(id, candidates[id] ?? config, node) === undefined,
	);
}

export function optionalAddonIssue(
	addon: OptionalAddon,
	config: ForgeConfig,
	node?: string,
) {
	if (isDeploymentProvider(addon)) {
		const other = config.addons?.find(
			(id) => id !== addon && isDeploymentProvider(id),
		);

		if (other !== undefined)
			return `${addon} and ${other} are deployment providers. Choose only one.`;
	}

	if (addon === "github-deploy") return deploymentTarget(config).issue;

	if (addon === "expo-eas") {
		if (config.mobile !== "expo")
			return "expo-eas needs an Expo app. Choose Expo for mobile or remove expo-eas.";

		if (
			config.webName === addon ||
			config.webApps?.some((app) => app.name === addon)
		)
			return "Rename the expo-eas web app before adding the Expo EAS addon.";
	}

	if (addon === "cloudflare-api") return cloudflareApiIssue(config, node);

	if (dockerProviders.has(addon) && !hasAddon(config, "docker-api"))
		return `${addon} needs docker-api. Select both or add docker-api first.`;

	if (addon === "docker-api" || dockerProviders.has(addon)) {
		if (!supportsDockerApi(config))
			return "docker-api needs pnpm, one TanStack Router app and Hono without RPC, email or a worker. Choose no auth or database, or use Better Auth with Drizzle and PostgreSQL without a hosted provider.";

		if (node !== undefined) return dockerApiImage(node).issue;
	}

	if (addon === "production-check" && !supportsProductionCheck(config))
		return "production-check supports one Next.js or TanStack Router app with Hono, or one self-hosted Next.js app. You can include a worker. Remove production-check to use a different setup.";

	if (
		addon === "redis-cache" &&
		(config.backend !== "hono" ||
			(config.runtime !== undefined && config.runtime !== "Node.js"))
	)
		return "redis-cache needs a Hono backend running on Node.js. Choose Hono and Node.js or remove redis-cache.";

	if (addon === "local-services" && localServiceNames(config).length === 0)
		return "local-services needs PostgreSQL without a hosted provider or redis-cache. Choose one or remove local-services.";

	if (addon === "vercel-web") return vercelWebIssue(config);
	if (config.authentication === "workos") return workosAddonIssue(addon);
}

function cloudflareApiIssue(config: ForgeConfig, node?: string) {
	const issue = singleHonoIssue("cloudflare-api", config);
	if (issue !== undefined) return issue;

	if (node !== undefined) {
		const version = node
			.replace(/^(\d+)$/, "$1.0")
			.replace(/^(\d+\.\d+)$/, "$1.0");

		const order = compareCliVersions(version, wranglerMinimumNode);
		if (order === undefined)
			return `Forge couldn't verify the Node.js version for cloudflare-api. Pin a numeric Node.js version of ${wranglerMinimumNode} or later.`;

		if (order < 0)
			return `cloudflare-api needs Node.js ${wranglerMinimumNode} or later to run Wrangler.`;
	}

	const unsupported =
		config.authentication ??
		config.databaseProvider ??
		config.database ??
		config.orm ??
		config.addons?.find((id) => id === "redis-cache" || id === "docker-api");

	if (unsupported !== undefined)
		return `cloudflare-api needs a stateless Hono API. Remove ${unsupported} or choose a different deployment target.`;
}

function vercelWebIssue(config: ForgeConfig) {
	if (config.packageManager !== undefined && config.packageManager !== "pnpm")
		return `vercel-web needs pnpm. You selected ${config.packageManager}.`;

	if (config.web !== "nextjs")
		return `vercel-web needs Next.js. You selected ${config.web ?? "no web app"}.`;

	if (config.backend !== undefined && config.backend !== "self")
		return `vercel-web can't run a standalone ${config.backend} API. Host the API in Next.js.`;

	const secondary = config.webApps?.[0];
	if (secondary !== undefined)
		return `vercel-web supports one app. Remove the secondary app ${secondary.name}.`;

	if (config.rpc !== undefined)
		return `vercel-web doesn't support ${config.rpc}. Choose None for RPC or pass --rpc none.`;

	const extra =
		config.mobile ??
		config.desktop ??
		(hasAddon(config, "worker") ? "worker" : undefined);

	if (extra !== undefined)
		return `vercel-web doesn't support ${extra}. Choose one or the other.`;

	const { authentication, orm, database } = config;
	if (
		authentication === undefined &&
		orm === undefined &&
		database === undefined &&
		config.databaseProvider === undefined
	)
		return;

	if (
		authentication === "better-auth" &&
		orm === "drizzle" &&
		database === "postgresql"
	)
		return;

	const selected = listAnd.format([
		authentication === undefined
			? "no auth"
			: authenticationProviders.label(authentication),
		orm === undefined ? "no ORM" : orms.label(orm),
		database === undefined ? "no database" : databases.label(database),
	]);

	return `vercel-web needs Better Auth, Drizzle and PostgreSQL together, or no auth or database. You selected ${selected}. Remove vercel-web before changing stacks and add it back afterward.`;
}
