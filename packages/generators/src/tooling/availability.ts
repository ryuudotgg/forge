import { authUsesEmail } from "../auth/methods";
import { workosAddonIssue } from "../auth/workos";
import { type ForgeConfig, hasAddon, type OptionalAddon } from "../config";
import { nodeBookwormSlimDigests } from "../versions";

function supportsDockerApi(config: ForgeConfig) {
	if (
		(config.packageManager ?? "pnpm") !== "pnpm" ||
		config.backend !== "hono" ||
		config.web !== "tanstack-router" ||
		config.webApps?.length ||
		config.mobile !== undefined ||
		config.desktop !== undefined ||
		config.rpc !== undefined ||
		config.emailProvider !== undefined ||
		config.databaseProvider !== undefined ||
		authUsesEmail(config) ||
		hasAddon(config, "worker")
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

export function optionalAddonIssue(
	addon: OptionalAddon,
	config: ForgeConfig,
	node?: string,
) {
	if (addon === "docker-api" && !supportsDockerApi(config))
		return "docker-api needs pnpm, one TanStack Router app and Hono without RPC, email or a worker. Choose no auth or database, or use Better Auth with Drizzle and PostgreSQL without a hosted provider.";

	if (addon === "docker-api" && node !== undefined)
		return dockerApiImage(node).issue;

	if (addon === "production-check" && !supportsProductionCheck(config))
		return "production-check supports one Next.js or TanStack Router app with Hono, or one self-hosted Next.js app. You can include a worker. Remove production-check to use a different setup.";

	if (config.authentication === "workos") return workosAddonIssue(addon);
}
