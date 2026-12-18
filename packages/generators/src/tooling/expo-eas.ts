import {
	defineAddon,
	ensuredModuleTarget,
	leafTextFile,
	Refusal,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { versions } from "../versions";
import { optionalAddonIssue } from "./availability";

const settings = {
	cli: { version: versions.easCli.version, appVersionSource: "remote" },
	build: {
		preview: { distribution: "internal", environment: "preview" },
		production: {
			distribution: "store",
			environment: "production",
			autoIncrement: true,
		},
	},
};

const expoEas = defineAddon<ResolvedForgeConfig, "expo-eas", "expo">({
	id: "expo-eas",
	name: "Expo EAS",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	compatibility: { app: { frameworks: ["expo"] } },
	when: (config) => hasAddon(config, "expo-eas"),
	contribute: ({ config }) => {
		const message = optionalAddonIssue("expo-eas", config);
		if (message !== undefined) throw new Refusal({ message });

		const json = `${JSON.stringify(settings, null, 2)}\n`;
		return [
			leafTextFile(ensuredModuleTarget("mobile"), "eas.json", json, {
				update: "starter",
			}),
		];
	},
});

export default catalogued(expoEas, {
	description:
		"Write eas.json for internal previews and store builds of the Expo app on iOS and Android.",
	keywords: ["android", "deployment", "eas", "expo", "ios"],
	summary: "Configure preview and production builds with EAS Build.",
});
