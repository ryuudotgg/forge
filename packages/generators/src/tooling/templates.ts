import { defineRecipe, marker } from "@ryuugg/core";

export const toolingRecipes = {
	"commitlint/commitlint.config.ts": defineRecipe(
		"tooling/commitlint/commitlint.config.ts",
	),
	"github/ci.yml": defineRecipe("tooling/github/ci.yml", {
		markers: {
			CHECK_STEP: marker.token,
			CHECK_WS_COMMAND: marker.token,
			TYPECHECK_COMMAND: marker.token,
			TEST_COMMAND: marker.token,
		},
	}),
	"github/forge-update.yml": defineRecipe("tooling/github/forge-update.yml", {
		markers: { PRODUCER: marker.token },
	}),
	"github/setup-action.bun.yml": defineRecipe(
		"tooling/github/setup-action.bun.yml",
	),
	"github/setup-action.npm.yml": defineRecipe(
		"tooling/github/setup-action.npm.yml",
	),
	"github/setup-action.pnpm.yml": defineRecipe(
		"tooling/github/setup-action.pnpm.yml",
	),
	"github/setup-action.yarn.yml": defineRecipe(
		"tooling/github/setup-action.yarn.yml",
	),
	"lefthook/commit-msg.yml": defineRecipe("tooling/lefthook/commit-msg.yml", {
		markers: { COMMITLINT_COMMAND: marker.token },
	}),
	"lefthook/lefthook.yml": defineRecipe("tooling/lefthook/lefthook.yml", {
		markers: { PRE_COMMIT_JOBS: marker.token },
	}),
	"vitest/src/forge.test.ts": defineRecipe("tooling/vitest/src/forge.test.ts"),
	"vitest/vitest.config.ts": defineRecipe("tooling/vitest/vitest.config.ts"),
	"vscode/extensions.json": defineRecipe("tooling/vscode/extensions.json", {
		markers: { LINTER_EXTENSION: marker.token },
	}),
	"vscode/settings.json": defineRecipe("tooling/vscode/settings.json", {
		markers: { EDITOR_SETTINGS: marker.token, FIX_ALL_SETTING: marker.token },
	}),
};
