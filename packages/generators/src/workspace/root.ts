import {
	defineAddon,
	ForgeError,
	type FrameworkDefinition,
	leafTextFile,
	projectTarget,
	runtimeCommand,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceScripts,
} from "@ryuugg/core";
import { Effect } from "effect";
import { resolveDatabaseProvider } from "../data/providers";
import { deps } from "../deps";
import {
	frameworkBuildOutputs,
	frameworksInPlay,
} from "../registry/frameworks-in-play";
import { catalogued } from "../registry/types";
import { workosFields } from "../required-env";
import type { ResolvedForgeConfig } from "../resolved-config";
import { packageOverrides } from "./overrides";
import { readmeFile } from "./readme";

const root = defineAddon<ResolvedForgeConfig, "root">({
	id: "root",
	name: "Root Workspace",
	version: "0.1.0",
	category: "workspace",
	exclusive: true,
	targetMode: "single",
	when: () => true,
	contribute: ({ commandVersions, config, frameworks }) =>
		Effect.gen(function* () {
			const runtime = config.runtime ?? "Node.js";
			const runtimeCommandName = runtimeCommand(runtime);

			const packageManagerCommandName = config.pm;

			const runtimeVersion = commandVersions[runtimeCommandName];
			if (runtimeVersion === undefined)
				return yield* new ForgeError({
					message: `Command Version Missing: ${runtimeCommandName}`,
				});

			const nodeVersion = commandVersions.node;
			if (nodeVersion === undefined)
				return yield* new ForgeError({
					message: "Command Version Missing: node",
				});

			const packageManagerVersion = commandVersions[packageManagerCommandName];
			if (packageManagerVersion === undefined)
				return yield* new ForgeError({
					message: `Command Version Missing: ${packageManagerCommandName}`,
				});

			return buildContributions(
				config,
				runtimeVersion,
				packageManagerVersion,
				nodeVersion,
				frameworks,
			);
		}),
});

function buildContributions(
	config: ResolvedForgeConfig,
	runtimeVersion: string,
	packageManagerVersion: string,
	nodeVersion: string,
	frameworks: ReadonlyArray<FrameworkDefinition>,
) {
	const slug = config.slug;

	const runtime = config.runtime ?? "Node.js";
	const runtimeCommandName = runtimeCommand(runtime);

	const packageManagerCommandName = config.pm;

	const packageJson: Record<string, unknown> = {
		name: slug,
		private: true,
		packageManager: `${packageManagerCommandName}@${packageManagerVersion}`,
		engines: {
			[runtimeCommandName]: runtimeVersion,
			[packageManagerCommandName]: `^${packageManagerVersion}`,
		},
	};

	if (packageManagerCommandName !== "pnpm")
		packageJson.workspaces = ["apps/*", "packages/*", "tooling/*"];

	const overrides = packageOverrides(config);
	if (packageManagerCommandName !== "pnpm" && Object.keys(overrides).length > 0)
		packageJson[
			packageManagerCommandName === "yarn" ? "resolutions" : "overrides"
		] = overrides;

	const tsconfigDevDep = {
		name: `@${slug}/tsconfig`,
		version: "workspace:*",
		type: "devDependencies" as const,
	};

	const scripts: Record<string, string> = {
		build: "turbo run build",
		"check:ws": "sherif",
		dev: "turbo run dev",
		typecheck: "turbo run typecheck",
	};

	const workosEnv =
		config.authentication === "workos"
			? Object.values(workosFields).map(({ name }) => name)
			: undefined;

	const dbEnv =
		config.orm !== undefined
			? resolveDatabaseProvider(config).envVars.map(({ name }) => name)
			: [];

	const buildTask: Record<string, unknown> = {
		dependsOn: ["^build"],
		inputs: ["$TURBO_DEFAULT$", ".env*", "$TURBO_ROOT$/.env"],
	};

	if (workosEnv) buildTask.env = workosEnv;
	else if (dbEnv.length > 0) buildTask.env = dbEnv;

	const outputs = frameworkBuildOutputs(frameworksInPlay(config, frameworks));
	if (outputs.length > 0) buildTask.outputs = outputs;

	return [
		surfaceLines(projectTarget(), "gitattributes", [".forge/** -text"], {
			section: "Forge state",
		}),
		surfaceJson(projectTarget(), "rootPackageJson", packageJson),
		surfaceDependencies(projectTarget(), "rootPackageJson", [
			tsconfigDevDep,
			{ ...deps.sherif, type: "devDependencies" },
			{ ...deps.turbo, type: "devDependencies" },
			{ ...deps.typescript, type: "devDependencies" },
		]),
		surfaceScripts(projectTarget(), "rootPackageJson", scripts),
		surfaceJson(projectTarget(), "workspaceConfig", {
			$schema: "https://turborepo.com/schema.json",
			ui: "tui",
			tasks: {
				build: buildTask,
				typecheck: { dependsOn: ["^typecheck"] },
				dev: {
					cache: false,
					persistent: true,
					...(workosEnv && { env: workosEnv }),
				},
			},
		}),
		leafTextFile(projectTarget(), ".nvmrc", `v${nodeVersion}\n`),
		readmeFile(config, frameworks),
	];
}

export default catalogued(root, {
	description:
		"Internal project bootstrap metadata and root workspace shaping for managed Forge projects.",
	hidden: true,
	keywords: ["internal", "root", "workspace"],
	summary: "Internal root project bootstrap.",
});
