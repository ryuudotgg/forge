import addonSelect from "./addons/select";
import authCustomUI from "./auth/custom-ui";
import authMethods from "./auth/methods";
import authPlugins from "./auth/plugins";
import authProvider from "./auth/provider";
import backendFramework from "./backend/framework";
import rpc from "./backend/rpc";
import database from "./data/database";
import databaseProvider from "./data/database-provider";
import orm from "./data/orm";
import emailProvider from "./email/provider";
import generate from "./generate";
import intro from "./intro";
import outro from "./outro";
import desktop from "./platforms/desktop";
import mobile from "./platforms/mobile";
import platformSelect from "./platforms/select";
import web from "./platforms/web";
import webApps from "./platforms/web-apps";
import webName from "./platforms/web-name";
import gitInit from "./post/git-init";
import installDeps from "./post/install-deps";
import catalogs from "./project/catalogs";
import linter from "./project/linter";
import name from "./project/name";
import packageManager from "./project/package-manager";
import path from "./project/path";
import runtime from "./project/runtime";
import nativeStyleFramework from "./style/native-framework";
import uiLibrary from "./style/ui-library";
import webStyleFramework from "./style/web-framework";
import summary from "./summary";
import type { Step } from "./types";

const allSteps: Step[] = [
	intro,

	name,
	path,
	runtime,
	packageManager,
	catalogs,
	linter,

	platformSelect,
	web,
	webName,
	webApps,
	desktop,
	mobile,

	backendFramework,
	rpc,

	database,
	orm,
	databaseProvider,

	authProvider,
	authMethods,
	authPlugins,
	authCustomUI,

	webStyleFramework,
	nativeStyleFramework,
	uiLibrary,

	addonSelect,
	emailProvider,

	summary,
	generate,

	installDeps,
	gitInit,

	outro,
];

export const steps = allSteps.filter((step) => step.announced === undefined);

const announcements: ReadonlyMap<string, string> = new Map(
	allSteps.flatMap((step) =>
		step.announced === undefined || step.configKey === null
			? []
			: [[step.configKey ?? step.id, step.announced] as const],
	),
);

export function announcedKeyIssue(key: string): string | undefined {
	const announcement = announcements.get(key);
	return announcement === undefined
		? undefined
		: `Your config file sets ${JSON.stringify(key)}. ${announcement}`;
}
