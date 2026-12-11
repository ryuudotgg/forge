import { ensuredModuleTarget, leafTextFile } from "@ryuugg/core";
import type { ForgeConfig } from "../config";
import type { ResolvedForgeConfig } from "../resolved-config";
import { interpolate, readTemplate, replaceAnchor } from "../template";
import type { WebAppInstance } from "../web-apps";

function homeRpc(config: ForgeConfig, instance: WebAppInstance) {
	return instance.primary ? config.rpc : undefined;
}

function renderHome(
	config: ResolvedForgeConfig,
	instance: WebAppInstance,
	shape: { readonly declaration: string; readonly components: string },
) {
	const rpc = homeRpc(config, instance);
	const signsIn = instance.primary && config.authentication === "better-auth";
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

	const home = interpolate(readTemplate("frameworks/home/home.tsx"), {
		PROJECT_NAME: config.name,
		"__HOME_IMPORTS__\n":
			rpc === undefined
				? ""
				: `import { ApiStatus } from "${shape.components}/api-status";\n\n`,
		__HOME_SECTIONS__: sections.join(""),
	});

	return replaceAnchor(home, "export function Home", shape.declaration);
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
						readTemplate(`api/${rpc}/web/api-status.tsx`),
						{ update: "starter" },
					),
				]),
	];
}
