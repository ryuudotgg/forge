import { ensuredModuleTarget, leafTextFile } from "@ryuugg/core";
import { apiRecipes } from "../api/templates";
import type { ForgeConfig } from "../config";
import type { ResolvedForgeConfig } from "../resolved-config";
import { projectHeading, templates } from "../template";
import type { WebAppInstance } from "../web-apps";
import { frameworkRecipes } from "./templates";

function homeRpc(config: ForgeConfig, instance: WebAppInstance) {
	return instance.primary ? config.rpc : undefined;
}

function renderHome(
	config: ResolvedForgeConfig,
	instance: WebAppInstance,
	shape: { readonly declaration: string; readonly components: string },
) {
	const rpc = homeRpc(config, instance);
	const signsIn =
		instance.primary &&
		(config.authentication === "better-auth" ||
			config.authentication === "workos");

	const sections = [
		...(rpc === undefined ? [] : ["      <ApiStatus />\n"]),
		...(signsIn
			? [
					`      <a className="text-sm underline underline-offset-4" href="/sign-in">\n`,
					"        Sign in\n",
					"      </a>\n",
				]
			: []),
	];

	const home = templates.render(frameworkRecipes["home/home.tsx"], {
		PROJECT_HEADING: projectHeading(config.name),
		HOME_IMPORTS:
			rpc === undefined
				? ""
				: `import { ApiStatus } from "${shape.components}/api-status";\n\n`,
		HOME_SECTIONS: sections.join(""),
		HOME_DECLARATION: shape.declaration,
	});

	return home;
}

export function nextjsHomePage(
	config: ResolvedForgeConfig,
	instance: WebAppInstance,
): string {
	return renderHome(config, instance, {
		declaration: "export default function Page",
		components: "../components",
	});
}

export function homeScreenContributions(
	config: ResolvedForgeConfig,
	instance: WebAppInstance,
	sourceRoot: string,
) {
	const rpc = homeRpc(config, instance);
	const target = ensuredModuleTarget(instance.key);
	const root = sourceRoot === "" ? "components" : `${sourceRoot}/components`;
	return [
		...(instance.framework === "nextjs"
			? []
			: [
					leafTextFile(
						target,
						`${root}/home.tsx`,
						renderHome(config, instance, {
							declaration: "export function Home",
							components: ".",
						}),
						{ update: "starter" },
					),
				]),
		...(rpc === undefined
			? []
			: [
					leafTextFile(
						target,
						`${root}/api-status.tsx`,
						templates.render(apiRecipes[`${rpc}/web/api-status.tsx`], {}),
						{ update: "starter" },
					),
				]),
	];
}
