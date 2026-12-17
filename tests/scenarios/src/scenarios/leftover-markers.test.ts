import * as NodeServices from "@effect/platform-node/NodeServices";
import { CliVersion, CoreLive, leftoverMarkers, Planner } from "@ryuugg/core";
import {
	builtins,
	forgeConfigSchema,
	templates,
	withWebAppPorts,
} from "@ryuugg/generators";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { projectFiles } from "../byte-identity";
import { type SmokeConfig, smokeConfigs } from "../smoke-configs";
import {
	createProject,
	type ScenarioProject,
	scenarioConfig,
	withScenarioWorkspace,
} from "../utils/harness";

const layer = CoreLive.pipe(
	Layer.provide(Layer.succeed(CliVersion, { version: "test-cli-version" })),
	Layer.provideMerge(NodeServices.layer),
);

const commandVersions = {
	node: process.versions.node,
	pnpm: "10.0.0",
	npm: "10.0.0",
	yarn: "4.0.0",
	bun: "1.2.0",
};

async function renderedFiles(workspace: ScenarioProject, config: SmokeConfig) {
	if (process.env.FORGE_RECORD_CONFIGS || config.web === undefined) {
		await createProject(workspace, config);

		const files = await projectFiles(workspace.projectRoot);
		return Array.from(files, ([path, content]) => ({
			path,
			content: content.toString("utf-8"),
		}));
	}

	const { given } = scenarioConfig(config);
	const input = withWebAppPorts(
		Schema.decodeUnknownSync(forgeConfigSchema)(given),
	);

	const plan = await Effect.runPromise(
		Effect.gen(function* () {
			const planner = yield* Planner;
			return yield* planner.planCreate(
				workspace.projectRoot,
				input,
				builtins,
				commandVersions,
			);
		}).pipe(Effect.provide(layer)),
	);

	return plan.writes;
}

function markerValues(names: ReadonlyArray<string>, value: string) {
	return Object.fromEntries(names.map((name) => [name, value]));
}

describe("leftover markers", () => {
	it("names every smoke config once", () => {
		const names = smokeConfigs.map(({ name }) => name);
		expect(new Set(names).size).toBe(names.length);
	});

	it.concurrent.for(smokeConfigs)(
		"leaves no marker in the $name project",
		{ timeout: 120_000 },
		async ({ name, config }, { expect }) => {
			await withScenarioWorkspace(
				`leftover-${name.replaceAll(" ", "-")}`,
				async (workspace) => {
					const files = await renderedFiles(workspace, config);
					const leftovers = files.flatMap(({ path, content }) => {
						const tokens = leftoverMarkers(content, builtins.recipes.literals);
						return tokens.length === 0 ? [] : [{ file: path, tokens }];
					});

					expect(files.length, name).toBeGreaterThan(0);
					expect(leftovers, name).toEqual([]);
				},
			);
		},
	);

	it.for(builtins.recipes.recipes)(
		"renders $path with no marker beyond its literals",
		(recipe) => {
			const names = Object.keys(recipe.markers);
			const literals = new Set<string>(recipe.literals);
			for (const value of ["probe", ""]) {
				const rendered = templates.renderLoose(
					recipe,
					markerValues(names, value),
				);

				expect(
					leftoverMarkers(rendered, literals),
					`${recipe.path} with every marker set to "${value}"`,
				).toEqual([]);
			}
		},
	);
});
