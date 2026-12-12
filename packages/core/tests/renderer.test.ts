import { Cause, Effect, Exit, Option } from "effect";
import { describe, expect, it } from "vitest";
import { ForgeError } from "../src/errors";
import {
	type DiscoveredModule,
	defineFramework,
	ensuredModuleTarget,
	type FrameworkDefinition,
	projectTarget,
	Renderer,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceScripts,
	surfaceText,
} from "../src/index";
import type { DependencyFormat } from "../src/operations";
import type { SurfaceRenderContribution } from "../src/renderer";

function appModule(
	framework: string,
	slots: Record<string, string> = {},
): DiscoveredModule {
	return {
		framework,
		id: "abcde",
		root: "apps/web",
		slots,
		template: { id: "base", version: 1 },
		type: "app",
	};
}

function packageModule(slots: Record<string, string>): DiscoveredModule {
	return {
		capabilities: [],
		id: "fghij",
		packageType: "db",
		root: "packages/x",
		slots,
		template: { id: "base", version: 1 },
		type: "package",
	};
}

function render(
	inputs: ReadonlyArray<SurfaceRenderContribution>,
	modules: ReadonlyArray<DiscoveredModule>,
	format?: DependencyFormat,
	frameworks: ReadonlyArray<FrameworkDefinition> = [],
) {
	return Effect.runPromise(
		Renderer.render(inputs, modules, format, frameworks).pipe(
			Effect.provide(Renderer.Default),
		),
	);
}

async function renderFailure(
	inputs: ReadonlyArray<SurfaceRenderContribution>,
	modules: ReadonlyArray<DiscoveredModule>,
	frameworks: ReadonlyArray<FrameworkDefinition> = [],
) {
	const exit = await Effect.runPromiseExit(
		Renderer.render(inputs, modules, undefined, frameworks).pipe(
			Effect.provide(Renderer.Default),
		),
	);

	if (!Exit.isFailure(exit)) throw new Error("Expected Render Failure");

	const failure = Cause.findErrorOption(exit.cause);
	if (Option.isNone(failure)) throw new Error("Expected Render Failure");

	return failure.value;
}

describe("renderer", () => {
	it.each([
		{ baseStarter: true, overrideStarter: true, update: "starter" },
		{ baseStarter: false, overrideStarter: true, update: undefined },
		{ baseStarter: true, overrideStarter: false, update: undefined },
	])(
		"uses the conservative text update policy for %j",
		async ({ baseStarter, overrideStarter, update }) => {
			const base = surfaceText(ensuredModuleTarget("web"), "layout", "base", {
				priority: 0,
				...(baseStarter ? { update: "starter" } : {}),
			});

			const override = surfaceText(
				ensuredModuleTarget("web"),
				"layout",
				"override",
				{
					priority: 1,
					...(overrideStarter ? { update: "starter" } : {}),
				},
			);

			const rendered = await render(
				[
					{
						bucket: { kind: "module", moduleId: "abcde" },
						contribution: base,
						definitionId: "base",
						order: 0,
					},
					{
						bucket: { kind: "module", moduleId: "abcde" },
						contribution: override,
						definitionId: "override",
						order: 1,
					},
				],
				[appModule("nextjs", { layout: "app/layout.tsx" })],
			);

			expect(rendered).toHaveLength(1);
			expect(rendered[0]?.content).toBe("override");
			expect(rendered[0]?.update).toBe(update);
			expect(rendered[0]?.mergeKind).toBe(
				update === "starter" ? undefined : "text",
			);

			if (!baseStarter) expect(base).not.toHaveProperty("update");
			if (update === undefined)
				expect(rendered[0]).not.toHaveProperty("update");
		},
	);

	it("combines package json surface contributions into a sorted artifact", async () => {
		const inputs = [
			{
				bucket: { kind: "project" },
				contribution: surfaceScripts(projectTarget(), "rootPackageJson", {
					test: "vitest",
				}),
				definitionId: "scripts",
				order: 2,
			},
			{
				bucket: { kind: "project" },
				contribution: surfaceJson(projectTarget(), "rootPackageJson", {
					name: "acme",
					private: true,
				}),
				definitionId: "root",
				order: 0,
			},
			{
				bucket: { kind: "project" },
				contribution: surfaceJson(projectTarget(), "rootPackageJson", {
					scripts: { test: "vitest run" },
				}),
				definitionId: "override",
				order: 3,
			},
			{
				bucket: { kind: "project" },
				contribution: surfaceDependencies(projectTarget(), "rootPackageJson", [
					{
						name: "react",
						type: "dependencies",
						version: "^19.0.0",
					},
					{
						catalog: "dev",
						name: "typescript",
						type: "devDependencies",
						version: "^5.0.0",
					},
				]),
				definitionId: "deps",
				order: 1,
			},
		] satisfies ReadonlyArray<SurfaceRenderContribution>;

		const rendered = await render(inputs, [], {
			catalogs: "scoped",
			useWorkspaceProtocol: true,
		});

		expect(rendered).toHaveLength(1);
		expect(rendered[0]?.bucket).toEqual({ kind: "project" });
		expect(rendered[0]?.key).toBe("rootPackageJson");
		expect(rendered[0]?.kind).toBe("surface");
		expect(rendered[0]?.path).toBe("package.json");
		expect(rendered[0]?.definitionIds).toEqual([
			"scripts",
			"root",
			"override",
			"deps",
		]);

		expect(rendered[0]?.content).toBe(
			`${[
				"{",
				'  "name": "acme",',
				'  "private": true,',
				'  "scripts": {',
				'    "test": "vitest run"',
				"  },",
				'  "dependencies": {',
				'    "react": "^19.0.0"',
				"  },",
				'  "devDependencies": {',
				'    "typescript": "catalog:dev"',
				"  }",
				"}",
			].join("\n")}\n`,
		);
	});

	it("interleaves json fragments by priority before definition order", async () => {
		const inputs = [
			{
				bucket: { kind: "project" },
				contribution: surfaceJson(
					projectTarget(),
					"rootPackageJson",
					{ exports: { "./last": "./last.ts" } },
					{ priority: 2 },
				),
				definitionId: "core",
				order: 0,
			},
			{
				bucket: { kind: "project" },
				contribution: surfaceJson(
					projectTarget(),
					"rootPackageJson",
					{ exports: { "./middle": "./middle.ts" } },
					{ priority: 1 },
				),
				definitionId: "adapter",
				order: 1,
			},
			{
				bucket: { kind: "project" },
				contribution: surfaceJson(projectTarget(), "rootPackageJson", {
					exports: { "./first": "./first.ts" },
				}),
				definitionId: "core",
				order: 0,
			},
		] satisfies ReadonlyArray<SurfaceRenderContribution>;

		const rendered = await render(inputs, []);
		const packageJson: unknown = JSON.parse(rendered[0]?.content ?? "");
		if (
			typeof packageJson !== "object" ||
			packageJson === null ||
			!("exports" in packageJson) ||
			typeof packageJson.exports !== "object" ||
			packageJson.exports === null
		)
			throw new Error("Rendered Exports Missing");

		expect(Object.keys(packageJson.exports)).toEqual([
			"./first",
			"./middle",
			"./last",
		]);
	});

	it("renders explicit versions when the dependency format disables the catalog", async () => {
		const inputs = [
			{
				bucket: { kind: "project" },
				contribution: surfaceDependencies(projectTarget(), "rootPackageJson", [
					{
						catalog: "",
						name: "react",
						type: "dependencies",
						version: "^19.0.0",
					},
					{
						name: "@acme/ui",
						type: "dependencies",
						version: "workspace:*",
					},
				]),
				definitionId: "deps",
				order: 0,
			},
		] satisfies ReadonlyArray<SurfaceRenderContribution>;

		const rendered = await render(inputs, [], {
			catalogs: "none",
			useWorkspaceProtocol: false,
		});

		expect(rendered).toHaveLength(1);
		expect(rendered[0]?.path).toBe("package.json");
		expect(JSON.parse(rendered[0]?.content ?? "{}")).toEqual({
			dependencies: {
				"@acme/ui": "*",
				react: "^19.0.0",
			},
		});
	});

	it("renders module surfaces through the module slot map", async () => {
		const inputs = [
			{
				bucket: { kind: "module", moduleId: "abcde" },
				contribution: surfaceText(
					ensuredModuleTarget("web"),
					"layout",
					"export default function Layout() {}\n",
				),
				definitionId: "nextjs/base",
				order: 0,
			},
		] satisfies ReadonlyArray<SurfaceRenderContribution>;

		const rendered = await render(inputs, [
			appModule("nextjs", { layout: "app/(site)/layout.tsx" }),
		]);

		expect(rendered).toEqual([
			{
				bucket: { kind: "module", moduleId: "abcde" },
				content: "export default function Layout() {}\n",
				definitionIds: ["nextjs/base"],
				key: "layout",
				kind: "surface",
				mergeKind: "text",
				path: "apps/web/app/(site)/layout.tsx",
			},
		]);
	});

	it("renders line surfaces with deduped lines and appended sections", async () => {
		const inputs = [
			{
				bucket: { kind: "project" },
				contribution: surfaceLines(projectTarget(), "gitignore", [
					"node_modules",
					"dist",
				]),
				definitionId: "base",
				order: 0,
			},
			{
				bucket: { kind: "project" },
				contribution: surfaceLines(projectTarget(), "gitignore", [
					"dist",
					".turbo",
				]),
				definitionId: "turbo",
				order: 1,
			},
			{
				bucket: { kind: "project" },
				contribution: surfaceLines(projectTarget(), "gitignore", [".next"], {
					section: "Next",
				}),
				definitionId: "nextjs",
				order: 2,
			},
		] satisfies ReadonlyArray<SurfaceRenderContribution>;

		const rendered = await render(inputs, []);

		expect(rendered).toEqual([
			{
				bucket: { kind: "project" },
				content: "node_modules\ndist\n.turbo\n\n# Next\n.next\n",
				definitionIds: ["base", "turbo", "nextjs"],
				key: "gitignore",
				kind: "surface",
				mergeKind: "lines",
				path: ".gitignore",
			},
		]);
	});

	it("renders the gitattributes surface as a lines merge at the root", async () => {
		const rendered = await render(
			[
				{
					bucket: { kind: "project" },
					contribution: surfaceLines(
						projectTarget(),
						"gitattributes",
						[".forge/** -text"],
						{ section: "Forge state" },
					),
					definitionId: "root",
					order: 0,
				},
			],
			[],
		);

		expect(rendered).toEqual([
			{
				bucket: { kind: "project" },
				content: "# Forge state\n.forge/** -text\n",
				definitionIds: ["root"],
				key: "gitattributes",
				kind: "surface",
				mergeKind: "lines",
				path: ".gitattributes",
			},
		]);
	});

	it("prefers the highest priority text contribution", async () => {
		const inputs = [
			{
				bucket: { kind: "module", moduleId: "abcde" },
				contribution: surfaceText(
					ensuredModuleTarget("web"),
					"layout",
					"override layout\n",
					{ priority: 1 },
				),
				definitionId: "override",
				order: 0,
			},
			{
				bucket: { kind: "module", moduleId: "abcde" },
				contribution: surfaceText(
					ensuredModuleTarget("web"),
					"layout",
					"base layout\n",
					{ priority: 0 },
				),
				definitionId: "base",
				order: 1,
			},
		] satisfies ReadonlyArray<SurfaceRenderContribution>;

		const rendered = await render(inputs, [
			appModule("nextjs", { layout: "app/layout.tsx" }),
		]);

		expect(rendered).toHaveLength(1);
		expect(rendered[0]?.content).toBe("override layout\n");
	});

	it("leaves JSONC tsconfig surfaces non-mergeable", async () => {
		const rendered = await render(
			[
				{
					bucket: { kind: "module", moduleId: "abcde" },
					contribution: surfaceJson(ensuredModuleTarget("web"), "tsconfig", {
						compilerOptions: { strict: true },
					}),
					definitionId: "nextjs/tsconfig",
					order: 0,
				},
			],
			[appModule("nextjs")],
		);

		expect(rendered[0]?.path).toBe("apps/web/tsconfig.json");
		expect(rendered[0]?.mergeKind).toBeUndefined();
	});

	it("never marks .env mergeable regardless of contribution kind", async () => {
		const rendered = await render(
			[
				{
					bucket: { kind: "project" },
					contribution: surfaceJson(projectTarget(), "rootEnv", {
						SECRET: "generated",
					}),
					definitionId: "malformed-env",
					order: 0,
				},
			],
			[],
		);

		expect(rendered[0]?.path).toBe(".env");
		expect(rendered[0]?.mergeKind).toBeUndefined();
	});

	it("fails when text contributions tie at the top priority", async () => {
		const error = await renderFailure(
			[
				{
					bucket: { kind: "module", moduleId: "abcde" },
					contribution: surfaceText(
						ensuredModuleTarget("web"),
						"layout",
						"left\n",
					),
					definitionId: "left",
					order: 0,
				},
				{
					bucket: { kind: "module", moduleId: "abcde" },
					contribution: surfaceText(
						ensuredModuleTarget("web"),
						"layout",
						"right\n",
					),
					definitionId: "right",
					order: 1,
				},
			],
			[appModule("nextjs", { layout: "app/layout.tsx" })],
		);

		expect(error._tag).toBe("ForgeError");
		expect(error).toBeInstanceOf(ForgeError);
		expect(error.message).toBe(
			"apps/web/app/layout.tsx gets text from both left and right at the same priority.",
		);
	});

	it("fails when definitions contribute mixed kinds to one surface", async () => {
		const error = await renderFailure(
			[
				{
					bucket: { kind: "module", moduleId: "abcde" },
					contribution: surfaceText(
						ensuredModuleTarget("web"),
						"layout",
						"left\n",
					),
					definitionId: "left",
					order: 0,
				},
				{
					bucket: { kind: "module", moduleId: "abcde" },
					contribution: surfaceJson(ensuredModuleTarget("web"), "layout", {
						side: "right",
					}),
					definitionId: "right",
					order: 1,
				},
			],
			[appModule("nextjs", { layout: "app/layout.tsx" })],
		);

		expect(error._tag).toBe("ForgeError");
		expect(error.message).toBe(
			"apps/web/app/layout.tsx gets different kinds of content from left and right.",
		);
	});

	it("resolves the framework config surface from the framework definition", async () => {
		const framework = defineFramework({
			buildOutputs: ["dist/**"],
			configFile: "forge.config.ts",
			id: "forge-web",
			ignoreDirs: [".forge-web/"],
			name: "Forge Web",
			sourceRoot: "",
			slots: [],
			tsconfigPreset: { content: {}, name: "forge-web" },
		});

		const inputs = [
			{
				bucket: { kind: "module", moduleId: "abcde" },
				contribution: surfaceText(
					ensuredModuleTarget("web"),
					"frameworkConfig",
					"export default {};\n",
				),
				definitionId: "forge-web/config",
				order: 0,
			},
		] satisfies ReadonlyArray<SurfaceRenderContribution>;

		const rendered = await render(inputs, [appModule("forge-web")], undefined, [
			framework,
		]);

		expect(rendered).toHaveLength(1);
		expect(rendered[0]?.path).toBe("apps/web/forge.config.ts");
	});

	it("fails the framework config surface for unsupported frameworks", async () => {
		const error = await renderFailure(
			[
				{
					bucket: { kind: "module", moduleId: "abcde" },
					contribution: surfaceText(
						ensuredModuleTarget("web"),
						"frameworkConfig",
						"export default {};\n",
					),
					definitionId: "remix/config",
					order: 0,
				},
			],
			[appModule("remix")],
		);

		expect(error._tag).toBe("ForgeError");
		expect(error.message).toBe(
			"apps/web uses remix, which has no config file for remix/config to write.",
		);
	});

	it("fails the framework config surface when the framework has no config file", async () => {
		const framework = defineFramework({
			buildOutputs: [],
			id: "configless",
			ignoreDirs: [],
			name: "Configless",
			sourceRoot: "",
			slots: [],
			tsconfigPreset: { content: {}, name: "configless" },
		});

		const error = await renderFailure(
			[
				{
					bucket: { kind: "module", moduleId: "abcde" },
					contribution: surfaceText(
						ensuredModuleTarget("web"),
						"frameworkConfig",
						"export default {};\n",
					),
					definitionId: "configless/config",
					order: 0,
				},
			],
			[appModule("configless")],
			[framework],
		);

		expect(error.message).toBe(
			"apps/web uses configless, which has no config file for configless/config to write.",
		);
	});

	it("fails when a module slot is missing", async () => {
		const error = await renderFailure(
			[
				{
					bucket: { kind: "module", moduleId: "abcde" },
					contribution: surfaceText(
						ensuredModuleTarget("web"),
						"db",
						"export {};\n",
					),
					definitionId: "drizzle/base",
					order: 0,
				},
			],
			[appModule("nextjs", { layout: "app/layout.tsx" })],
		);

		expect(error._tag).toBe("ForgeError");
		expect(error.message).toBe(
			"apps/web has no db slot for drizzle/base to write to.",
		);
	});

	it("renders package module slot surfaces", async () => {
		const inputs = [
			{
				bucket: { kind: "module", moduleId: "fghij" },
				contribution: surfaceText(
					ensuredModuleTarget("web"),
					"client",
					'export const client = "db";\n',
				),
				definitionId: "db/base",
				order: 0,
			},
		] satisfies ReadonlyArray<SurfaceRenderContribution>;

		const rendered = await render(inputs, [
			packageModule({ client: "src/client.ts" }),
		]);

		expect(rendered).toHaveLength(1);
		expect(rendered[0]?.path).toBe("packages/x/src/client.ts");
	});

	it("fails when a project bucket targets a module surface", async () => {
		const error = await renderFailure(
			[
				{
					bucket: { kind: "project" },
					contribution: surfaceText(projectTarget(), "layout", "export {};\n"),
					definitionId: "broken",
					order: 0,
				},
			],
			[],
		);

		expect(error._tag).toBe("ForgeError");
		expect(error.message).toBe(
			"The layout surface exists only inside a module, so broken can't write it to the whole project.",
		);
	});

	it("fails when the target module is not discovered", async () => {
		const error = await renderFailure(
			[
				{
					bucket: { kind: "module", moduleId: "zzzzz" },
					contribution: surfaceText(
						ensuredModuleTarget("web"),
						"layout",
						"export {};\n",
					),
					definitionId: "orphan",
					order: 0,
				},
			],
			[],
		);

		expect(error._tag).toBe("ForgeError");
		expect(error.message).toBe(
			"The layout surface from orphan targets module zzzzz, which this project doesn't have.",
		);
	});
});
