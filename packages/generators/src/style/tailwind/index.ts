import {
	defineAddon,
	moduleCapabilities,
	templateModuleTarget,
} from "@ryuugg/core";
import { catalogued } from "../../registry/types";
import type { ResolvedForgeConfig } from "../../resolved-config";

const tailwind = defineAddon<ResolvedForgeConfig, "tailwind", "nextjs">({
	id: "tailwind",
	name: "Tailwind CSS",
	version: "0.1.0",
	category: "style",
	exclusive: true,
	dependencies: [{ id: "ui", type: "addon" }],
	targetMode: "single",
	when: (config) => config.style === "tailwind",
	contribute: () => [
		moduleCapabilities(templateModuleTarget("ui", 1), ["tailwind"]),
	],
});

export default catalogued(tailwind, {
	description:
		"Adds Tailwind CSS to compatible app and shared UI surfaces managed by Forge.",
	keywords: ["css", "styles", "tailwind"],
	summary: "Add Tailwind CSS support.",
});
