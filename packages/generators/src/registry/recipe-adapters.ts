import type {
	AdapterContext,
	AdapterDefinition,
	AddonId,
	Contribution,
	EnsuredModuleTarget,
	FrameworkId,
	ReadTemplate,
	RecipeMarkerValues,
	RenderedRecipeAsset,
	ResolvedModuleTarget,
	SlotPath,
	TemplateAssetDefinition,
	TemplateMarker,
	TemplateRecipeDefinition,
} from "@ryuugg/core";
import {
	defineAdapter,
	leafTextFile,
	renderRecipeAsset,
	slotPath,
} from "@ryuugg/core";

type RecipeModuleTarget = EnsuredModuleTarget | ResolvedModuleTarget;

interface RecipeAdapterOptions<
	Config,
	Addon extends AddonId,
	Markers extends Readonly<Record<string, TemplateMarker>>,
	Assets extends ReadonlyArray<TemplateAssetDefinition>,
> {
	readonly recipe: TemplateRecipeDefinition<Addon, Markers, Assets>;
	readonly frameworks?: ReadonlyArray<{ readonly id: FrameworkId }>;
	readonly readTemplate: ReadTemplate;
	readonly requiredSlots?: ReadonlyArray<string>;
	readonly markers: (
		context: AdapterContext<Config>,
	) => RecipeMarkerValues<Markers>;
	readonly target: (
		asset: Assets[number],
		context: AdapterContext<Config>,
	) => RecipeModuleTarget;
	readonly include?: (
		asset: Assets[number],
		context: AdapterContext<Config>,
	) => boolean;
	readonly path?: (
		asset: Assets[number],
		rendered: RenderedRecipeAsset,
		context: AdapterContext<Config>,
	) => string | SlotPath;
	readonly content?: (
		asset: Assets[number],
		content: string,
		context: AdapterContext<Config>,
	) => string;
	readonly before?: (
		context: AdapterContext<Config>,
	) => ReadonlyArray<Contribution>;
	readonly after?: (
		context: AdapterContext<Config>,
	) => ReadonlyArray<Contribution>;
}

function variantHosts(
	recipe: TemplateRecipeDefinition,
): ReadonlyArray<FrameworkId> {
	const hostSets = recipe.assets.flatMap((asset) =>
		asset._tag === "SlotAssetDefinition" ? [Object.keys(asset.variants)] : [],
	);

	const [hosts, ...others] = hostSets;
	if (hosts === undefined || hosts.length === 0)
		throw new Error(`Recipe Hosts Missing: ${recipe.addon}`);

	const sameHosts = (other: ReadonlyArray<string>) =>
		other.length === hosts.length &&
		other.every((host) => hosts.includes(host));

	if (!others.every(sameHosts))
		throw new Error(`Recipe Hosts Ambiguous: ${recipe.addon}`);

	return hosts;
}

export function deriveRecipeAdapters<
	Config,
	const Addon extends AddonId,
	const Markers extends Readonly<Record<string, TemplateMarker>>,
	const Assets extends ReadonlyArray<TemplateAssetDefinition>,
>(
	options: RecipeAdapterOptions<Config, Addon, Markers, Assets>,
): ReadonlyArray<AdapterDefinition<Config, Addon>> {
	const frameworks =
		options.frameworks?.map((framework) => framework.id) ??
		variantHosts(options.recipe);

	return frameworks.map((framework) =>
		defineAdapter<Config, Addon>({
			addon: options.recipe.addon,
			framework,
			requiredSlots: options.requiredSlots,
			contribute: (context) => {
				const markers = options.markers(context);
				const recipeContributions = options.recipe.assets
					.filter((asset) => options.include?.(asset, context) ?? true)
					.map((asset) => {
						const rendered = renderRecipeAsset(
							options.recipe,
							asset,
							context.framework,
							{
								markers,
								readTemplate: options.readTemplate,
								slots: context.slots,
							},
						);

						const target = options.target(asset, context);
						const path =
							options.path?.(asset, rendered, context) ??
							(asset._tag === "SlotAssetDefinition"
								? slotPath(target, asset.slot)
								: rendered.destination);

						return leafTextFile(
							target,
							path,
							options.content?.(asset, rendered.content, context) ??
								rendered.content,
						);
					});

				return [
					...(options.before?.(context) ?? []),
					...recipeContributions,
					...(options.after?.(context) ?? []),
				];
			},
		}),
	);
}
