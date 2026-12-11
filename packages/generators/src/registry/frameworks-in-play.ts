import { isDeepStrictEqual } from "node:util";
import type { FrameworkDefinition } from "@ryuugg/core";
import { type ForgeConfig, hasAddon } from "../config";
import { webAppPlacements } from "../web-apps";
import { mobileAppFrameworkInPlay } from "./mobiles";

function frameworkFor(
	frameworks: ReadonlyArray<FrameworkDefinition>,
	id: string,
) {
	const framework = frameworks.find((entry) => entry.id === id);
	if (!framework) throw new Error(`Framework Definition Missing: ${id}`);
	return framework;
}

export function frameworksInPlay(
	config: ForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition>,
): ReadonlyArray<FrameworkDefinition> {
	const ids = new Set(
		[
			...webAppPlacements(config).map((placement) => placement.framework),
			frameworks.some((framework) => framework.id === config.backend)
				? config.backend
				: undefined,
			hasAddon(config, "worker") ? "hono" : undefined,
			mobileAppFrameworkInPlay(config),
		].filter((id) => id !== undefined),
	);

	return [...ids].map((id) => frameworkFor(frameworks, id));
}

export function frameworkBuildOutputs(
	frameworks: ReadonlyArray<FrameworkDefinition>,
): ReadonlyArray<string> {
	return [
		...new Set(frameworks.flatMap((framework) => framework.buildOutputs)),
	];
}

export function frameworkIgnoreDirs(
	frameworks: ReadonlyArray<FrameworkDefinition>,
): ReadonlyArray<string> {
	return [...new Set(frameworks.flatMap((framework) => framework.ignoreDirs))];
}

export function frameworkTsconfigPresets(
	frameworks: ReadonlyArray<FrameworkDefinition>,
): ReadonlyArray<FrameworkDefinition["tsconfigPreset"]> {
	const presets = new Map<
		string,
		{
			readonly framework: FrameworkDefinition;
			readonly preset: FrameworkDefinition["tsconfigPreset"];
		}
	>();

	for (const framework of frameworks) {
		const preset = framework.tsconfigPreset;
		const existing = presets.get(preset.name);
		if (!existing) {
			presets.set(preset.name, { framework, preset });
			continue;
		}

		if (!isDeepStrictEqual(existing.preset.content, preset.content))
			throw new Error(
				`TypeScript Preset Conflict: ${preset.name} is defined differently by ${existing.framework.id} and ${framework.id}`,
			);
	}

	return [...presets.values()].map(({ preset }) => preset);
}
