import { defineRecipe } from "@ryuugg/core";

export const sharedRecipes = {
	"packages/shared/src/id.ts": defineRecipe("shared/packages/shared/src/id.ts"),
	"packages/shared/src/index.ts": defineRecipe(
		"shared/packages/shared/src/index.ts",
	),
	"packages/shared/src/types.ts": defineRecipe(
		"shared/packages/shared/src/types.ts",
	),
};
