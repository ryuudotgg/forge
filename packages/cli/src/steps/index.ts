import { authenticationProviders } from "@ryuugg/generators";
import { listAnd } from "../utils/list";
import addonSelect from "./addons/select";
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

export const steps: Step[] = [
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
	mobile,

	backendFramework,
	rpc,

	database,
	orm,
	databaseProvider,

	authProvider,
	authMethods,
	authPlugins,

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

const customUIProviders = ["workos", "clerk"] as const;

const announcements: ReadonlyMap<string, string> = new Map([
	[
		"authenticationCustomUI",
		`It only applies to ${listAnd.format(customUIProviders.map((id) => authenticationProviders.label(id)))}, and we don't support them yet.`,
	],
]);

export function announcedKeyIssue(key: string): string | undefined {
	const announcement = announcements.get(key);
	return announcement === undefined
		? undefined
		: `Your config file sets ${JSON.stringify(key)}. ${announcement}`;
}
