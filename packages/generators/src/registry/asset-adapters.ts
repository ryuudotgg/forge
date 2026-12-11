import type {
	AdapterContext,
	AdapterDefinition,
	AddonAssetsDefinition,
	AddonId,
	AssetValues,
	Contribution,
	EnsuredModuleTarget,
	FrameworkId,
	RenderedRecipeAsset,
	ResolvedModuleTarget,
	SlotPath,
	TemplateAssetDefinition,
} from "@ryuugg/core";
import {
	defineAdapter,
	leafTextFile,
	renderAsset,
	slotPath,
} from "@ryuugg/core";
import { templates } from "../template";

type AssetModuleTarget = EnsuredModuleTarget | ResolvedModuleTarget;

interface AssetAdapterOptions<
	Config,
	Addon extends AddonId,
	Assets extends ReadonlyArray<TemplateAssetDefinition>,
> {
	readonly assets: AddonAssetsDefinition<Addon, Assets>;
	readonly frameworks?: ReadonlyArray<{ readonly id: FrameworkId }>;
	readonly requiredSlots?: ReadonlyArray<string>;
	readonly values: (
		context: AdapterContext<Config>,
	) => AssetValues<Assets> & Readonly<Record<string, string>>;
	readonly target: (
		asset: Assets[number],
		context: AdapterContext<Config>,
	) => AssetModuleTarget;
	readonly include?: (
		asset: Assets[number],
		context: AdapterContext<Config>,
	) => boolean;
	readonly path?: (
		asset: Assets[number],
		rendered: RenderedRecipeAsset,
		context: AdapterContext<Config>,
	) => string | SlotPath;
	readonly before?: (
		context: AdapterContext<Config>,
	) => ReadonlyArray<Contribution>;
	readonly after?: (
		context: AdapterContext<Config>,
	) => ReadonlyArray<Contribution>;
}

function variantHosts(
	group: AddonAssetsDefinition,
): ReadonlyArray<FrameworkId> {
	const hostSets = group.assets.flatMap((asset) =>
		asset._tag === "SlotAssetDefinition" ? [Object.keys(asset.variants)] : [],
	);

	const [hosts, ...others] = hostSets;
	if (hosts === undefined || hosts.length === 0)
		throw new Error(`Recipe Hosts Missing: ${group.addon}`);

	const sameHosts = (other: ReadonlyArray<string>) =>
		other.length === hosts.length &&
		other.every((host) => hosts.includes(host));

	if (!others.every(sameHosts))
		throw new Error(`Recipe Hosts Ambiguous: ${group.addon}`);

	return hosts;
}

export function deriveAssetAdapters<
	Config,
	const Addon extends AddonId,
	const Assets extends ReadonlyArray<TemplateAssetDefinition>,
>(
	options: AssetAdapterOptions<Config, Addon, Assets>,
): ReadonlyArray<AdapterDefinition<Config, Addon>> {
	const frameworks =
		options.frameworks?.map((framework) => framework.id) ??
		variantHosts(options.assets);

	return frameworks.map((framework) =>
		defineAdapter<Config, Addon>({
			addon: options.assets.addon,
			framework,
			requiredSlots: options.requiredSlots,
			contribute: (context) => {
				const values = options.values(context);
				const assetContributions = options.assets.assets
					.filter((asset) => options.include?.(asset, context) ?? true)
					.map((asset) => {
						const rendered = renderAsset(
							options.assets,
							asset,
							context.framework,
							{ source: templates, values, slots: context.slots },
						);

						const target = options.target(asset, context);
						const path =
							options.path?.(asset, rendered, context) ??
							(asset._tag === "SlotAssetDefinition"
								? slotPath(target, asset.slot)
								: rendered.destination);

						return leafTextFile(target, path, rendered.content);
					});

				return [
					...(options.before?.(context) ?? []),
					...assetContributions,
					...(options.after?.(context) ?? []),
				];
			},
		}),
	);
}
