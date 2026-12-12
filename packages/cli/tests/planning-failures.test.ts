import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Contribution,
	defineAddon,
	defineFramework,
	defineRegistry,
	defineTemplate,
	ensureAppModule,
	ensuredModuleTarget,
	ensurePackageModule,
	leafTextFile,
	projectTarget,
	surfaceText,
} from "@ryuugg/core";
import * as generators from "@ryuugg/generators";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import generateStep from "../src/steps/generate";

vi.mock("@clack/prompts", () => ({ log: { error: vi.fn() } }));

const web = ensuredModuleTarget("web");

const framework = defineFramework({
	id: "fake",
	configFile: "fake.config.ts",
	buildOutputs: [],
	ignoreDirs: [],
	name: "Fake Framework",
	sourceRoot: "",
	slots: ["layout"],
	tsconfigPreset: { content: {}, name: "fake" },
});

const template = defineTemplate<generators.ResolvedForgeConfig>({
	id: "fake/base",
	framework: "fake",
	name: "Fake Base",
	version: 1,
	category: "web",
	when: () => true,
	contribute: () => [
		ensureAppModule("web", "apps/web", {
			framework: "fake",
			template: { id: "fake/base", version: 1 },
			slots: { layout: "app/layout.tsx" },
		}),
	],
});

function addon(id: string, contributions: ReadonlyArray<Contribution>) {
	return defineAddon<generators.ResolvedForgeConfig>({
		id,
		name: id,
		version: "0.1.0",
		category: "tooling",
		exclusive: false,
		targetMode: "single",
		when: () => true,
		contribute: () => contributions,
	});
}

async function createFailure(
	addons: ReadonlyArray<ReturnType<typeof addon>>,
): Promise<string> {
	vi.spyOn(generators, "loadDefinitionRegistry").mockReturnValue({
		catalog: [],
		registry: {
			...defineRegistry({
				frameworks: [framework],
				templates: [template],
				addons: [...addons],
			}),
			resolveConfig: generators.resolveForgeConfig,
		},
	});

	const directory = await mkdtemp(join(tmpdir(), "forge-planning-failure-"));
	try {
		const failure = await generateStep
			.execute({ path: directory, slug: "acme" }, false)
			.then(
				() => undefined,
				(error: unknown) => error,
			);

		if (!(failure instanceof Error)) throw new Error("Expected Create Failure");
		return failure.message;
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
}

describe("planning failure sentences", () => {
	beforeEach(() => {
		vi.spyOn(generators, "probeWorkspaceCommandVersions").mockReturnValue(
			Effect.succeed({ node: "22.11.0", npm: "11.0.0", pnpm: "10.12.1" }),
		);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it.each([
		{
			name: "two addons writing one leaf file",
			addons: [
				addon("left", [leafTextFile(projectTarget(), "shared.txt", "left\n")]),
				addon("right", [
					leafTextFile(projectTarget(), "shared.txt", "right\n"),
				]),
			],
			sentence: "shared.txt is written by both left and right.",
		},
		{
			name: "two artifacts claiming one write path",
			addons: [
				addon("left", [surfaceText(web, "layout", "left\n")]),
				addon("right", [leafTextFile(web, "app/layout.tsx", "right\n")]),
			],
			sentence:
				"apps/web/app/layout.tsx is written by both left and right as two different files.",
		},
		{
			name: "two text contributions to one surface at the same priority",
			addons: [
				addon("left", [surfaceText(web, "layout", "left\n")]),
				addon("right", [surfaceText(web, "layout", "right\n")]),
			],
			sentence:
				"apps/web/app/layout.tsx gets text from both left and right at the same priority.",
		},
		{
			name: "a contribution to a slot its module lacks",
			addons: [addon("left", [surfaceText(web, "trpc", "left\n")])],
			sentence: "apps/web has no trpc slot for left to write to.",
		},
		{
			name: "an ensured module declared as both an app and a package",
			addons: [
				addon("right", [
					ensurePackageModule("ui", "apps/web", {
						packageType: "library",
						template: { id: "fake/base", version: 1 },
						capabilities: [],
						slots: {},
					}),
				]),
			],
			sentence:
				"apps/web is an app for fake/base, but right declares it as a package.",
		},
	])("names the file and addons for $name", async ({ addons, sentence }) => {
		const message = await createFailure(addons);

		expect(message).toBe(`We couldn't create this project. ${sentence}`);
		expect(message).not.toMatch(/Render Failed: Error:/);
		expect(message).not.toMatch(/(^|\. )[A-Z][a-z]+( [A-Z][a-z]+)+(\.|:|$)/);
	});
});
