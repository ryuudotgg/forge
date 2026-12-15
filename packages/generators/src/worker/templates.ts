import { defineRecipe, marker } from "@ryuugg/core";

export const workerRecipes = {
	"env.ts": defineRecipe("worker/env.ts", {
		markers: { WORKER_SECRET_SCHEMA: marker.token },
	}),
	"src/app.ts": defineRecipe("worker/src/app.ts"),
	"src/index.ts": defineRecipe("worker/src/index.ts"),
	"src/run.ts": defineRecipe("worker/src/run.ts"),
	"tsdown.config.ts": defineRecipe("worker/tsdown.config.ts", {
		markers: { SLUG: marker.token },
	}),
};
