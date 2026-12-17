import { note } from "@clack/prompts";
import {
	CommandProbe,
	Planner,
	packageManagerCommand,
	runtimeCommand,
} from "@ryuugg/core";
import {
	backends,
	type ForgeConfig,
	listVisibleAddons,
	loadDefinitionRegistry,
} from "@ryuugg/generators";
import { Cause, Effect, Exit, Option } from "effect";
import { asks } from "../run";
import { runCliEffect } from "../runtime";
import { listAnd } from "../utils/list";
import { webAppLabels } from "../utils/web-apps";
import { defineStep, SKIP } from "./types";

function formatLine(label: string, value: string) {
	return `${label}: ${value}`;
}

function summaryCommandVersions(config: ForgeConfig, node: string) {
	const runtime = runtimeCommand(config.runtime ?? "Node.js");
	const packageManager = packageManagerCommand(config.packageManager ?? "pnpm");
	return { [packageManager]: "0", [runtime]: "0", node };
}

const summaryStep = defineStep({
	id: "summary",
	group: "generate",
	configKey: null,

	shouldRun: () => true,

	async execute(config) {
		if (!asks()) return SKIP;

		const forgeConfig: ForgeConfig = config;
		const loadedRegistry = await loadDefinitionRegistry();
		const resolved = loadedRegistry.registry.resolveConfig(forgeConfig);
		const template = loadedRegistry.registry.templates.find(
			(entry) =>
				entry.category === "web" &&
				entry.framework === forgeConfig.web &&
				entry.when(resolved),
		);

		const framework = template
			? loadedRegistry.registry.frameworks.find(
					(entry) => entry.id === template.framework,
				)
			: undefined;

		const addons = (await listVisibleAddons())
			.filter((entry) =>
				loadedRegistry.registry.addons.some(
					(definition) =>
						definition.id === entry.id && definition.when(resolved),
				),
			)
			.map((entry) => entry.name);

		const lines = [
			formatLine("Framework", framework?.name ?? "None"),
			formatLine(
				"Backend",
				forgeConfig.backend ? backends.label(forgeConfig.backend) : "None",
			),
			formatLine("Template", template?.name ?? "None"),
			formatLine("Addons", addons.length > 0 ? addons.join(", ") : "None"),
		];

		if (forgeConfig.webApps?.length)
			lines.push(
				formatLine("Web apps", listAnd.format(webAppLabels(forgeConfig))),
			);

		const planExit = await runCliEffect(
			Effect.gen(function* () {
				const planner = yield* Planner;
				const node = forgeConfig.addons?.some(
					(id) => id === "docker-api" || id === "cloudflare-api",
				)
					? yield* CommandProbe.readVersion("node")
					: process.versions.node;

				return yield* planner.planCreate(
					config.path ?? ".",
					forgeConfig,
					loadedRegistry.registry,
					summaryCommandVersions(forgeConfig, node),
				);
			}),
		);

		if (Exit.isSuccess(planExit)) {
			const plan = planExit.value;
			const moduleRoots = Object.values(plan.manifest.modules)
				.map((record) => record.root)
				.filter((root): root is string => typeof root === "string");

			if (moduleRoots.length > 0)
				lines.push(formatLine("Modules", moduleRoots.join(", ")));
		} else if (Option.isNone(Cause.findErrorOption(planExit.cause)))
			console.error(Cause.squash(planExit.cause));

		note(lines.join("\n"), "Forge Plan");
		return SKIP;
	},
});

export default summaryStep;
