import type { ForgeConfig } from "../config";
import { resolvePackageManager } from "../pm";
import {
	effectCoreLastPublished,
	lightningcssReactNativeCssCompiles,
} from "../versions";

export function packageOverrides(
	config: ForgeConfig,
): Readonly<Record<string, string>> {
	const overrides: Record<string, string> = {};
	if (config.mobile === "expo" && config.nativeStyleFramework === "nativewind")
		overrides.lightningcss = lightningcssReactNativeCssCompiles;

	if (config.orm === "drizzle" && resolvePackageManager(config) === "npm")
		overrides.effect = effectCoreLastPublished;

	return overrides;
}
