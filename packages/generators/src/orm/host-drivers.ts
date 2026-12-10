import {
	ensuredModuleTarget,
	surfaceDependencies,
	surfaceScripts,
} from "@ryuugg/core";
import { apiHostFramework, apiHostModule } from "../api-host";
import type { ForgeConfig } from "../config";
import { standaloneBackendInPlay } from "../origins";
import { pmRunIn } from "../pm";
import type { ResolvedForgeConfig } from "../resolved-config";
import { catalogRef, type VersionKey, versions } from "../versions";

function driverHostModule(config: ForgeConfig) {
	const host = apiHostFramework(config);
	return standaloneBackendInPlay(config) !== undefined ||
		host === "react-router" ||
		host === "tanstack-start"
		? apiHostModule(config)
		: undefined;
}

// Vite resolves SSR externals from the app root and tsdown inlines any package the server does not declare, so a native driver only packages/db declares loses its binding.
export function hostDriverDependencies(
	config: ForgeConfig,
	runtimeDeps: ReadonlyArray<VersionKey>,
) {
	const module = driverHostModule(config);
	const drivers = runtimeDeps.filter(
		(key) => "hostDependency" in versions[key],
	);

	if (module === undefined || drivers.length === 0) return [];

	return [
		surfaceDependencies(
			ensuredModuleTarget(module),
			"packageJson",
			drivers.map((key) => ({
				...catalogRef(key, config),
				type: "dependencies" as const,
			})),
		),
	];
}

export function databaseHostContributions(config: ResolvedForgeConfig) {
	const module = apiHostModule(config);
	if (module === undefined) return [];

	const pm = config.pm;
	const dbPackage = {
		name: `@${config.slug}/db`,
		path: "../../packages/db",
	};

	return [
		surfaceDependencies(ensuredModuleTarget(module), "packageJson", [
			{ name: dbPackage.name, version: "workspace:*", type: "dependencies" },
		]),
		surfaceScripts(ensuredModuleTarget(module), "packageJson", {
			"db:generate": pmRunIn(pm, dbPackage, "generate"),
			"db:migrate": pmRunIn(pm, dbPackage, "migrate"),
			"db:push": pmRunIn(pm, dbPackage, "push"),
			"db:studio": pmRunIn(pm, dbPackage, "studio"),
		}),
	];
}
