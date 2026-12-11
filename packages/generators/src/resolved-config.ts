import { type PackageManagerId, packageManagerCommand } from "@ryuugg/core";
import type { ForgeConfig } from "./config";

export interface ResolvedForgeConfig extends ForgeConfig {
	readonly slug: string;
	readonly name: string;
	readonly pm: PackageManagerId;
}

export function resolveForgeConfig(config: ForgeConfig): ResolvedForgeConfig {
	const slug = config.slug ?? "my-app";
	return {
		...config,
		slug,
		name: config.name ?? slug,
		pm: packageManagerCommand(config.packageManager ?? "pnpm"),
	};
}
