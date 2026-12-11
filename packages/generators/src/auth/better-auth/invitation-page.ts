import { ensuredModuleTarget, leafTextFile } from "@ryuugg/core";
import type { ForgeConfig, WebFramework } from "../../config";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { interpolate, readTemplate } from "../../template";
import { primaryWebAppName } from "../../web-apps";
import { acceptInvitationSegment } from "../invitations";
import { resolveAuthPlugins } from "../plugins";

const invitationPageLayouts: Readonly<
	Record<WebFramework, { readonly path: string; readonly head: string }>
> = {
	nextjs: {
		path: `app/${acceptInvitationSegment}/[id]/page.tsx`,
		head: "nextjs",
	},
	"react-router": {
		path: `app/routes/${acceptInvitationSegment}.tsx`,
		head: "react-router",
	},
	"tanstack-router": {
		path: `src/routes/${acceptInvitationSegment}.$id.tsx`,
		head: "tanstack",
	},
	"tanstack-start": {
		path: `src/routes/${acceptInvitationSegment}.$id.tsx`,
		head: "tanstack",
	},
};

function invitationPageFramework(
	config: ForgeConfig,
): WebFramework | undefined {
	return resolveAuthPlugins(config).includes("organization")
		? config.web
		: undefined;
}

export function invitationPageContributions(config: ResolvedForgeConfig) {
	const framework = invitationPageFramework(config);
	if (framework === undefined) return [];

	const slug = config.slug;
	const layout = invitationPageLayouts[framework];
	const head = interpolate(
		readTemplate(`auth/better-auth/web/heads/${layout.head}.tsx`),
		{ SLUG: slug },
	);

	return [
		leafTextFile(
			ensuredModuleTarget(primaryWebAppName(config)),
			layout.path,
			interpolate(readTemplate("auth/better-auth/web/accept-invitation.tsx"), {
				"__PAGE_HEAD__\n": head,
			}),
		),
	];
}

export function reactRouterInvitationRoute(config: ForgeConfig): string {
	return invitationPageFramework(config) === "react-router"
		? `  route("${acceptInvitationSegment}/:id", "routes/${acceptInvitationSegment}.tsx"),\n`
		: "";
}
