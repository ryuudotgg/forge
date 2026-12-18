import { defineRecipe, marker } from "@ryuugg/core";
import { templates } from "../template";
import { versions } from "../versions";

const ciMarkers = {
	CHECK_STEP: marker.token,
	CHECK_WS_COMMAND: marker.token,
	TYPECHECK_COMMAND: marker.token,
	TEST_COMMAND: marker.token,
};

export const toolingRecipes = {
	"worker.ts": defineRecipe("tooling/worker.ts"),
	"postgres.yaml": defineRecipe("tooling/postgres.yaml"),
	"redis.yaml": defineRecipe("tooling/redis.yaml"),
	"cache.ts": defineRecipe("tooling/cache.ts"),
	"cache-example.ts": defineRecipe("tooling/cache-example.ts"),
	"check-production.mjs": defineRecipe("tooling/check-production.mjs", {
		markers: {
			CALLBACK_URL: marker.span("    __CALLBACK_URL__\n"),
			REDIS_URL: marker.span("    __REDIS_URL__\n"),
			HTTP_PROTOCOL: marker.token,
			SQLITE_PATH: marker.span("  __SQLITE_PATH__\n"),
		},
	}),
	"commitlint/commitlint.config.ts": defineRecipe(
		"tooling/commitlint/commitlint.config.ts",
	),
	"Dockerfile.api": defineRecipe("tooling/Dockerfile.api", {
		markers: {
			NPM_CACHE: marker.token,
			MODULE_MANIFESTS: marker.token,
			NODE_IMAGE: marker.token,
		},
	}),
	"Dockerfile.api.dockerignore": defineRecipe(
		"tooling/Dockerfile.api.dockerignore",
	),
	"fly.toml": defineRecipe("tooling/fly.toml", {
		markers: {
			DOCKERFILE: marker.token,
			IGNORE_FILE: marker.token,
			PORT: marker.tokens(2),
		},
	}),
	"github/ci.adopted.yml": defineRecipe("tooling/github/ci.adopted.yml", {
		markers: { SCRIPTS: marker.token },
	}),
	"github/ci.yml": defineRecipe("tooling/github/ci.yml", {
		markers: ciMarkers,
	}),
	"github/deploy.yml": defineRecipe("tooling/github/deploy.yml", {
		markers: {
			...ciMarkers,
			SETUP: marker.token,
			DIRECTORY: marker.tokens(2),
			INSTALL: marker.token,
			SETTINGS: marker.token,
			REQUIRE: marker.token,
			COMMAND: marker.token,
		},
	}),
	"github/prepare.cjs": defineRecipe("tooling/github/prepare.cjs", {
		markers: { YAML_VERSION: marker.token },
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

export function forgeUpdateProducer() {
	return templates.render(toolingRecipes["github/prepare.cjs"], {
		YAML_VERSION: versions.yaml.version,
	});
}

export function forgeUpdateWorkflow() {
	const script = [
		"node --input-type=commonjs <<'FORGE'",
		forgeUpdateProducer().trimEnd(),
		"resolveForge().then(prepare)",
		"FORGE",
	].join("\n");

	return templates.render(toolingRecipes["github/forge-update.yml"], {
		PRODUCER: script.replaceAll(/\n(?=.)/g, "\n          "),
	});
}
