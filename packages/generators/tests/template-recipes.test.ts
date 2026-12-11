import { renderAsset } from "@ryuugg/core";
import { describe, expect, it } from "vitest";
import { builtins } from "../src";
import { templates } from "../src/template";

// Variants also exist for frameworks that only get a client from another group's hooks.
function groupFrameworks(group: (typeof builtins.assets)[number]) {
	const declared = new Set(
		group.assets.flatMap((asset) =>
			asset._tag === "SharedAssetDefinition" ? [] : Object.keys(asset.variants),
		),
	);

	return builtins.frameworks.filter(
		(framework) =>
			(declared.size === 0 || declared.has(framework.id)) &&
			builtins.adapters.some(
				(adapter) =>
					adapter.addon === group.addon && adapter.framework === framework.id,
			),
	);
}

describe("first-party template assets", () => {
	it("resolves every asset for every adapter-covered framework", () => {
		for (const group of builtins.assets)
			for (const framework of groupFrameworks(group)) {
				const slots = Object.fromEntries(
					framework.slots.map((slot) => [slot, `slot:${slot}`]),
				);

				for (const asset of group.assets) {
					const recipes =
						asset._tag === "SharedAssetDefinition"
							? [asset.recipe]
							: Object.values(asset.variants);

					const values = Object.fromEntries(
						recipes.flatMap((recipe) =>
							Object.keys(recipe.markers).map((name) => [name, "probe"]),
						),
					);

					const rendered = renderAsset(group, asset, framework, {
						source: templates,
						values,
						slots,
					});

					expect(rendered.destination, `${group.addon}:${asset.name}`).not.toBe(
						"",
					);
				}
			}
	});

	it("serves every adapter framework from one of its addon's asset groups", () => {
		for (const adapter of builtins.adapters) {
			const served = builtins.assets
				.filter((group) => group.addon === adapter.addon)
				.flatMap((group) =>
					groupFrameworks(group).map((framework) => framework.id),
				);

			expect(served, `${adapter.addon}:${adapter.framework}`).toContain(
				adapter.framework,
			);
		}
	});
});
