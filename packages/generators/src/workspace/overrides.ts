import type { ResolvedForgeConfig } from "../resolved-config";
import {
	effectCoreLastPublished,
	expoFingerprintMinimatch,
	lightningcssReactNativeCssCompiles,
} from "../versions";

export function packageOverrides(
	config: ResolvedForgeConfig,
): Readonly<Record<string, string>> {
	const overrides: Record<string, string> = {};
	if (config.mobile === "expo" && config.pm === "pnpm")
		overrides["@expo/fingerprint>minimatch@^10"] = expoFingerprintMinimatch;

	if (config.mobile === "expo" && config.nativeStyleFramework === "nativewind")
		overrides.lightningcss = lightningcssReactNativeCssCompiles;

	if (config.orm === "drizzle" && config.pm === "npm")
		overrides.effect = effectCoreLastPublished;

	return overrides;
}
