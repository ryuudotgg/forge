import { defineRecipe } from "@ryuugg/core";

export const styleRecipes = {
	"nativewind/global.css": defineRecipe("style/nativewind/global.css"),
	"nativewind/metro.config.js": defineRecipe(
		"style/nativewind/metro.config.js",
	),
	"nativewind/nativewind-env.d.ts": defineRecipe(
		"style/nativewind/nativewind-env.d.ts",
	),
	"nativewind/postcss.config.mjs": defineRecipe(
		"style/nativewind/postcss.config.mjs",
	),
};
