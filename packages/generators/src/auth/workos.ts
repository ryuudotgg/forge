import { randomBytes } from "node:crypto";
import {
	defineAddon,
	ensuredModuleTarget,
	leafTextFile,
	projectTarget,
	Refusal,
	surfaceDependencies,
	surfaceLines,
} from "@ryuugg/core";
import type { ForgeConfig, OptionalAddon } from "../config";
import { envFileLine } from "../data/providers";
import { webDevOrigin } from "../origins";
import { catalogued } from "../registry/types";
import { workosFields } from "../required-env";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { catalogRef } from "../versions";
import { primaryWebAppName } from "../web-apps";
import { authRecipes } from "./templates";

export function workosAddonIssue(addon: OptionalAddon) {
	if (addon === "worker") return "WorkOS does not support a standalone worker.";
}

export function workosIssue(config: ForgeConfig): string | undefined {
	if (
		config.web !== "nextjs" ||
		config.webApps?.length ||
		(config.backend !== undefined && config.backend !== "self") ||
		config.mobile !== undefined ||
		config.desktop !== undefined ||
		config.platforms?.some((platform) => platform !== "web")
	)
		return "WorkOS needs one self-hosted Next.js app without a separate backend, mobile or desktop app.";

	for (const addon of config.addons ?? []) {
		const issue = workosAddonIssue(addon);
		if (issue !== undefined) return issue;
	}

	if (
		config.database !== undefined ||
		config.orm !== undefined ||
		config.databaseProvider !== undefined
	)
		return "WorkOS needs a project without a database or ORM.";

	if (config.rpc !== undefined) return "WorkOS doesn't support RPC.";

	if (config.authMethods !== undefined || config.authPlugins !== undefined)
		return "WorkOS doesn't support Better Auth methods or plugins.";
}

const files = [
	"proxy.ts",
	"app/sign-in/route.ts",
	"app/callback/route.ts",
	"app/account/page.tsx",
] as const;

const workos = defineAddon<ResolvedForgeConfig, "workos", "nextjs">({
	id: "workos",
	name: "WorkOS",
	version: "0.1.0",
	category: "auth",
	exclusive: true,
	targetMode: "single",
	compatibility: { app: { frameworks: ["nextjs"] } },
	when: (config) => config.authentication === "workos",
	contribute: ({ config }) => {
		const message = workosIssue(config);
		if (message !== undefined) throw new Refusal({ message });

		const target = ensuredModuleTarget(primaryWebAppName(config));
		const env = (password: string) => [
			envFileLine(workosFields.clientId.name, ""),
			envFileLine(workosFields.password.name, password),
			envFileLine(
				workosFields.redirect.name,
				`${webDevOrigin(config)}/callback`,
			),
		];

		return [
			surfaceDependencies(target, "packageJson", [
				{ ...catalogRef("workosAuthkit", config), type: "dependencies" },
				{ ...catalogRef("workosNode", config), type: "dependencies" },
			]),
			...files.map((path) =>
				leafTextFile(
					target,
					path,
					templates.render(authRecipes[`workos/${path}`], {}),
				),
			),
			surfaceLines(
				projectTarget(),
				"rootEnv",
				env(randomBytes(32).toString("hex")),
				{ section: "WorkOS" },
			),
			surfaceLines(projectTarget(), "rootEnvExample", env(""), {
				section: "WorkOS",
			}),
		];
	},
});

export default catalogued(workos, {
	description:
		"Add hosted WorkOS AuthKit sign-in to one self-hosted Next.js app without a database, ORM or RPC.",
	keywords: ["auth", "authentication", "authkit", "workos"],
	summary: "Hosted sign-in for Next.js with WorkOS AuthKit.",
});
