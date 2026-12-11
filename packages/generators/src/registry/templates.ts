import type { AnyRecipe } from "@ryuugg/core";
import { apiRecipes } from "../api/templates";
import { authRecipes } from "../auth/templates";
import { emailRecipes } from "../email/templates";
import { frameworkRecipes } from "../frameworks/templates";
import { ormRecipes } from "../orm/templates";
import { sharedRecipes } from "../shared/templates";
import { styleRecipes } from "../style/templates";
import { toolingRecipes } from "../tooling/templates";
import { uiRecipes } from "../ui/templates";
import { workerRecipes } from "../worker/templates";

export const firstPartyRecipes: ReadonlyArray<AnyRecipe> = [
	apiRecipes,
	authRecipes,
	emailRecipes,
	frameworkRecipes,
	ormRecipes,
	sharedRecipes,
	styleRecipes,
	toolingRecipes,
	uiRecipes,
	workerRecipes,
].flatMap((family) => Object.values(family));
