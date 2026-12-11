import { defineRecipe, marker } from "@ryuugg/core";

export const uiRecipes = {
	"packages/ui/postcss.config.mjs": defineRecipe(
		"ui/packages/ui/postcss.config.mjs",
	),
	"packages/ui/src/components/button.tsx": defineRecipe(
		"ui/packages/ui/src/components/button.tsx",
	),
	"packages/ui/src/components/input.tsx": defineRecipe(
		"ui/packages/ui/src/components/input.tsx",
	),
	"packages/ui/src/components/label.tsx": defineRecipe(
		"ui/packages/ui/src/components/label.tsx",
	),
	"packages/ui/src/lib/utils.ts": defineRecipe(
		"ui/packages/ui/src/lib/utils.ts",
	),
	"packages/ui/src/styles/globals.css": defineRecipe(
		"ui/packages/ui/src/styles/globals.css",
	),
	"web/components.json": defineRecipe("ui/web/components.json", {
		markers: {
			RSC: marker.token,
			SHADCN_STYLE: marker.token,
			SLUG: marker.tokens(2),
		},
	}),
};
