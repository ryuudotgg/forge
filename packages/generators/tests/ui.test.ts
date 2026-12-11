import {
	type AdapterModule,
	type Contribution,
	ensuredModuleTarget,
	mergeJson,
} from "@ryuugg/core";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { ForgeConfig } from "../src";
import {
	loadAddonDefinition,
	loadDefinitionRegistry,
	resolveForgeConfig,
} from "../src";
import { nextjsFramework } from "../src/frameworks/nextjs";
import { reactRouterFramework } from "../src/frameworks/react-router";
import { tanstackStartFramework } from "../src/frameworks/tanstack-start";
import { recordsUnstyledUi } from "../src/ui/web";
import { plannedProject } from "./planner-harness";

const { addon } = loadAddonDefinition("ui");
function contributionsFor(config: ForgeConfig): ReadonlyArray<Contribution> {
	const framework =
		config.web === "tanstack-start"
			? tanstackStartFramework
			: config.web === "react-router"
				? reactRouterFramework
				: nextjsFramework;

	const result = addon.contribute({
		commandVersions: {},
		config: resolveForgeConfig(config),
		frameworks: [framework],
	});

	if (result instanceof Promise || Effect.isEffect(result))
		throw new Error("Synchronous Contributions Expected: ui");

	const adapter = loadDefinitionRegistry().registry.adapters.find(
		(entry) => entry.addon === "ui" && entry.framework === framework.id,
	);

	if (!adapter) throw new Error(`Missing Adapter: ui:${framework.id}`);

	const slots =
		framework.id === "tanstack-start"
			? { layout: "src/routes/__root.tsx" }
			: framework.id === "react-router"
				? { layout: "app/root.tsx" }
				: { layout: "app/layout.tsx" };

	const module: AdapterModule = {
		config: {
			id: "abcde",
			type: "app",
			framework: framework.id,
			template: { id: `${framework.id}/base`, version: 1 },
			slots,
		},
		id: "abcde",
		root: "apps/web",
	};

	const adapted = adapter.contribute({
		config: resolveForgeConfig(config),
		framework,
		module,
		slots,
	});

	if (adapted instanceof Promise || Effect.isEffect(adapted))
		throw new Error("Synchronous Adapter Contributions Expected: ui");

	return [...result, ...adapted];
}

function byTag<Tag extends Contribution["_tag"]>(tag: Tag) {
	return (
		contribution: Contribution,
	): contribution is Extract<Contribution, { _tag: Tag }> =>
		contribution._tag === tag;
}

function must<T>(value: T | undefined, label: string): T {
	if (value === undefined) throw new Error(`Missing Contribution: ${label}`);
	return value;
}

function leafFile(
	contributions: ReadonlyArray<Contribution>,
	moduleKey: string,
	path: string,
) {
	return must(
		contributions
			.filter(byTag("LeafTextFileContribution"))
			.find(
				(entry) =>
					((entry.target._tag === "EnsuredModuleTarget" &&
						entry.target.moduleKey === moduleKey) ||
						(entry.target._tag === "ResolvedModuleTarget" &&
							moduleKey === "web")) &&
					entry.path === path,
			),
		`${moduleKey}/${path}`,
	);
}

function packageJsonSurface(
	contributions: ReadonlyArray<Contribution>,
	moduleKey = "ui",
) {
	const matches = contributions
		.filter(byTag("ManagedJsonSurfaceContribution"))
		.filter(
			(entry) =>
				entry.surface === "packageJson" &&
				entry.target._tag === "EnsuredModuleTarget" &&
				entry.target.moduleKey === moduleKey,
		)
		.sort((left, right) => (left.priority ?? 0) - (right.priority ?? 0));

	const first = must(matches[0], `${moduleKey} packageJson`);
	const value = matches.reduce<Record<string, unknown>>(
		(merged, entry) => mergeJson(merged, entry.value, entry.strategy ?? "deep"),
		{},
	);

	return { ...first, value };
}

function dependencySurface(
	contributions: ReadonlyArray<Contribution>,
	moduleKey = "ui",
) {
	const matches = contributions
		.filter(byTag("ManagedDependenciesSurfaceContribution"))
		.filter(
			(entry) =>
				entry.surface === "packageJson" &&
				((entry.target._tag === "EnsuredModuleTarget" &&
					entry.target.moduleKey === moduleKey) ||
					(entry.target._tag === "ResolvedModuleTarget" &&
						moduleKey === "web")),
		);

	const first = matches[0];
	if (!first) return undefined;

	return {
		...first,
		dependencies: matches.flatMap((entry) => entry.dependencies),
	};
}

function dependencyEntries(
	contributions: ReadonlyArray<Contribution>,
	moduleKey = "ui",
) {
	return must(
		dependencySurface(contributions, moduleKey),
		`${moduleKey} packageJson dependencies`,
	).dependencies;
}

const baseConfig: ForgeConfig = {
	slug: "acme",
	style: "tailwind",
	web: "nextjs",
};

describe("ui addon", () => {
	it("flags a ui install only when the config has no ui package", () => {
		const ui = [{ definitionId: "ui" }];

		expect(recordsUnstyledUi({ web: "nextjs" }, ui)).toBe(true);
		expect(recordsUnstyledUi({ style: "tailwind", web: "nextjs" }, ui)).toBe(
			false,
		);

		expect(
			recordsUnstyledUi({ web: "nextjs" }, [{ definitionId: "root" }]),
		).toBe(false);
	});

	it("activates for a web framework styled with Tailwind", () => {
		expect(
			addon.when(resolveForgeConfig({ style: "tailwind", web: "nextjs" })),
		).toBe(true);

		expect(
			addon.when(
				resolveForgeConfig({ style: "tailwind", web: "react-router" }),
			),
		).toBe(true);

		expect(addon.when(resolveForgeConfig({ web: "nextjs" }))).toBe(false);
		expect(addon.when(resolveForgeConfig({ style: "tailwind" }))).toBe(false);
	});

	it("emits the shadcn components.json for the ui package and the web app", () => {
		const contributions = contributionsFor(baseConfig);

		const uiComponents = leafFile(contributions, "ui", "components.json");
		expect(uiComponents.content.endsWith("\n")).toBe(true);

		const uiJson: unknown = JSON.parse(uiComponents.content);
		expect(uiJson).toMatchObject({
			$schema: "https://ui.shadcn.com/schema.json",
			rsc: true,
			style: "base-vega",
			tailwind: { css: "src/styles/globals.css", baseColor: "neutral" },
			aliases: {
				components: "@acme/ui/components",
				hooks: "@acme/ui/hooks",
				lib: "@acme/ui/lib",
				ui: "@acme/ui/components",
				utils: "@acme/ui/lib/utils",
			},
		});

		const appComponents = leafFile(contributions, "web", "components.json");
		const appJson: unknown = JSON.parse(appComponents.content);
		expect(appJson).toMatchObject({
			rsc: true,
			style: "base-vega",
			tailwind: { css: "../../packages/ui/src/styles/globals.css" },
			aliases: {
				components: "@/components",
				hooks: "@/hooks",
				lib: "@/lib",
				ui: "@acme/ui/components",
				utils: "@acme/ui/lib/utils",
			},
		});
	});

	it("disables React Server Components in apps outside Next.js", () => {
		const nonRscFrameworks: ReadonlyArray<"react-router" | "tanstack-start"> = [
			"react-router",
			"tanstack-start",
		];

		for (const web of nonRscFrameworks) {
			const contributions = contributionsFor({ ...baseConfig, web });
			const uiJson: unknown = JSON.parse(
				leafFile(contributions, "ui", "components.json").content,
			);

			const appJson: unknown = JSON.parse(
				leafFile(contributions, "web", "components.json").content,
			);

			expect(uiJson).toMatchObject({ rsc: true });
			expect(appJson).toMatchObject({
				rsc: false,
				aliases: { components: "@/components", hooks: "@/hooks", lib: "@/lib" },
			});
		}
	});

	it("flips to the radix style and drops the base-ui dependency", () => {
		const radix = contributionsFor({ ...baseConfig, uiLibrary: "radix" });

		const uiJson: unknown = JSON.parse(
			leafFile(radix, "ui", "components.json").content,
		);

		expect(uiJson).toMatchObject({ style: "radix-vega" });

		const appJson: unknown = JSON.parse(
			leafFile(radix, "web", "components.json").content,
		);

		expect(appJson).toMatchObject({ style: "radix-vega" });

		const radixNames = dependencyEntries(radix).map(({ name }) => name);
		expect(radixNames).not.toContain("@base-ui/react");

		const baseUiNames = dependencyEntries(contributionsFor(baseConfig)).map(
			({ name }) => name,
		);

		expect(baseUiNames).toContain("@base-ui/react");
	});

	it("ships the tailwind toolchain with the ui package", () => {
		const withTailwind = contributionsFor(baseConfig);
		expect(dependencyEntries(withTailwind, "ui")).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "tailwindcss",
					type: "devDependencies",
				}),
				expect.objectContaining({
					name: "@tailwindcss/postcss",
					type: "devDependencies",
				}),
				expect.objectContaining({
					name: "tw-animate-css",
					type: "dependencies",
				}),
				expect.objectContaining({ name: "shadcn", type: "devDependencies" }),
			]),
		);

		expect(dependencyEntries(withTailwind, "web")).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "tailwindcss",
					type: "devDependencies",
				}),
				expect.objectContaining({
					name: "@tailwindcss/postcss",
					type: "devDependencies",
				}),
			]),
		);

		const tanstackWithTailwind = contributionsFor({
			...baseConfig,
			web: "tanstack-start",
		});

		const tanstackUiNames = dependencyEntries(tanstackWithTailwind, "ui").map(
			({ name }) => name,
		);

		expect(tanstackUiNames).toContain("tailwindcss");
		expect(tanstackUiNames).not.toContain("@tailwindcss/postcss");
		expect(dependencyEntries(tanstackWithTailwind, "web")).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "tailwindcss",
					type: "devDependencies",
				}),
				expect.objectContaining({
					name: "@tailwindcss/vite",
					type: "devDependencies",
				}),
			]),
		);

		expect(
			dependencyEntries(tanstackWithTailwind, "web").map(({ name }) => name),
		).not.toContain("@tailwindcss/postcss");

		const reactRouterWithTailwind = contributionsFor({
			...baseConfig,
			web: "react-router",
		});

		expect(dependencyEntries(reactRouterWithTailwind, "web")).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "tailwindcss" }),
				expect.objectContaining({ name: "@tailwindcss/vite" }),
			]),
		);

		expect(
			dependencyEntries(reactRouterWithTailwind, "web").map(({ name }) => name),
		).not.toContain("@tailwindcss/postcss");

		const ensure = must(
			withTailwind.find(byTag("EnsureModuleContribution")),
			"ui module",
		);

		expect(ensure.moduleKey).toBe("ui");
		expect(ensure.root).toBe("packages/ui");
		expect(ensure.module).toMatchObject({
			capabilities: ["react", "ui", "tailwind"],
		});
	});

	it("keeps PostCSS config writes exclusive to Next.js", () => {
		const postcss = leafFile(
			contributionsFor(baseConfig),
			"web",
			"postcss.config.mjs",
		);

		expect(postcss.target).toEqual({
			_tag: "ResolvedModuleTarget",
			moduleId: "abcde",
			moduleRoot: "apps/web",
		});

		expect(postcss.content).toBe(
			'export { default } from "@acme/ui/postcss.config";\n',
		);

		const tanstack = contributionsFor({
			...baseConfig,
			web: "tanstack-start",
		});

		const tanstackPostcssFiles = tanstack
			.filter(byTag("LeafTextFileContribution"))
			.filter((entry) => entry.path === "postcss.config.mjs");

		expect(tanstackPostcssFiles).toEqual([]);
		expect(packageJsonSurface(tanstack).value.exports).not.toHaveProperty(
			"./postcss.config",
		);

		const ensure = must(
			tanstack.find(byTag("EnsureModuleContribution")),
			"ui module",
		);

		expect(ensure.module.slots).not.toHaveProperty("postcssConfig");

		const reactRouter = contributionsFor({
			...baseConfig,
			web: "react-router",
		});

		expect(
			reactRouter
				.filter(byTag("LeafTextFileContribution"))
				.filter((entry) => entry.path === "postcss.config.mjs"),
		).toEqual([]);
	});

	it("shapes the ui package exports and the shadcn add script per package manager", () => {
		const pnpm = packageJsonSurface(contributionsFor(baseConfig));

		expect(pnpm.target).toEqual(ensuredModuleTarget("ui"));
		expect(pnpm.value).toMatchObject({ name: "@acme/ui", private: true });
		expect(pnpm.value.exports).toEqual({
			"./globals.css": "./src/styles/globals.css",
			"./postcss.config": "./postcss.config.mjs",
			"./hooks/*": "./src/hooks/*.ts",
			"./lib/*": "./src/lib/*.ts",
			"./*": "./src/components/*.tsx",
		});

		expect(pnpm.value).toMatchObject({
			scripts: {
				typecheck: "tsc --noEmit",
				"ui-add": "pnpm dlx shadcn@latest add",
			},
		});

		const npm = packageJsonSurface(
			contributionsFor({ ...baseConfig, packageManager: "npm" }),
		);

		expect(npm.value).toMatchObject({
			scripts: { "ui-add": "npx shadcn@latest add" },
		});
	});

	it("generates ui package exports in exact resolver order", async () => {
		const exportsOrder = async (config: ForgeConfig) => {
			const plan = await plannedProject(config);
			const packageJson = must(
				plan.writes.find((write) => write.path === "packages/ui/package.json"),
				"generated packages/ui/package.json",
			);

			const parsed: unknown = JSON.parse(packageJson.content);
			if (
				typeof parsed !== "object" ||
				parsed === null ||
				!("exports" in parsed) ||
				typeof parsed.exports !== "object" ||
				parsed.exports === null
			)
				throw new Error("Generated UI Exports Missing");

			return Object.keys(parsed.exports);
		};

		expect(await exportsOrder(baseConfig)).toEqual([
			"./globals.css",
			"./postcss.config",
			"./hooks/*",
			"./lib/*",
			"./*",
		]);

		expect(
			await exportsOrder({ ...baseConfig, web: "tanstack-start" }),
		).toEqual(["./globals.css", "./hooks/*", "./lib/*", "./*"]);

		expect(await exportsOrder({ ...baseConfig, web: "react-router" })).toEqual([
			"./globals.css",
			"./hooks/*",
			"./lib/*",
			"./*",
		]);
	});

	it("renders every leaf template with placeholders interpolated", () => {
		const contributions = contributionsFor(baseConfig);
		const leaves = contributions.filter(byTag("LeafTextFileContribution"));

		expect(leaves.map((leaf) => leaf.path)).toEqual(
			expect.arrayContaining([
				"src/lib/utils.ts",
				"src/styles/globals.css",
				"postcss.config.mjs",
				"src/components/button.tsx",
			]),
		);

		for (const leaf of leaves) {
			const path =
				typeof leaf.path === "string"
					? leaf.path
					: `${leaf.path.module}:${leaf.path.slot}`;

			expect(leaf.content, path).not.toMatch(/__[A-Z_]+__/);
		}

		const utils = leafFile(contributions, "ui", "src/lib/utils.ts");
		expect(utils.content).toBe('export { cn } from "cn";\n');

		const uiNames = dependencyEntries(contributions, "ui").map(
			({ name }) => name,
		);

		expect(uiNames).toContain("cn");
		expect(uiNames).not.toContain("clsx");
		expect(uiNames).not.toContain("tailwind-merge");
	});
});
