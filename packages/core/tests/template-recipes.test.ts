import { describe, expect, it } from "vitest";
import {
	type AnyRecipe,
	defineAddonAssets,
	defineFramework,
	defineRecipe,
	defineRegistry,
	type FrameworkDefinition,
	inModule,
	inSourceRoot,
	leftoverMarkers,
	marker,
	renderAsset,
	sharedAsset,
	slotAsset,
	templateSource,
	variantAsset,
} from "../src/index";
import type { RecipeDefinition } from "../src/recipe";

const framework = defineFramework({
	id: "nextjs",
	configFile: "next.config.ts",
	buildOutputs: [".next/**"],
	ignoreDirs: [".next/"],
	name: "Next.js",
	sourceRoot: "src",
	slots: ["trpc"],
	tsconfigPreset: { content: {}, name: "nextjs" },
});

const tanstackStart = defineFramework({
	id: "tanstack-start",
	configFile: "app.config.ts",
	buildOutputs: [".output/**"],
	ignoreDirs: [".output/"],
	name: "TanStack Start",
	sourceRoot: "src",
	slots: ["trpc"],
	tsconfigPreset: { content: {}, name: "tanstack-start" },
});

function sourceOf(files: Readonly<Record<string, string>>) {
	return templateSource({
		read: (path) => {
			const file = files[path];
			if (file === undefined) throw new Error(`Fixture Missing: ${path}`);
			return file;
		},
		list: () => Object.keys(files),
	});
}

describe("recipe rendering", () => {
	it("replaces tokens and whole spans, and an empty span value deletes its text", () => {
		const recipe = defineRecipe("client.ts", {
			markers: {
				NAME: marker.token,
				AUTH_IMPORT: marker.span("// __AUTH_IMPORT__\n"),
				AUTH_ARG: marker.span("/* __AUTH_ARG__ */ "),
			},
		});

		const source = sourceOf({
			"client.ts":
				'// __AUTH_IMPORT__\nexport const name = "__NAME__";\ncall(/* __AUTH_ARG__ */ ctx);\n',
		});

		expect(
			source.render(recipe, {
				NAME: "acme",
				AUTH_IMPORT: 'import { auth } from "./auth";\n',
				AUTH_ARG: "auth, ",
			}),
		).toBe(
			'import { auth } from "./auth";\nexport const name = "acme";\ncall(auth, ctx);\n',
		);

		expect(
			source.render(recipe, { NAME: "acme", AUTH_IMPORT: "", AUTH_ARG: "" }),
		).toBe('export const name = "acme";\ncall(ctx);\n');
	});

	it("inserts values literally, never rescanning them for markers or replacement patterns", () => {
		const recipe = defineRecipe("name.ts", {
			markers: { A: marker.token, B: marker.token },
		});

		const source = sourceOf({ "name.ts": "__A__ __B__\n" });

		expect(source.render(recipe, { A: "__B__ $& $$", B: "b" })).toBe(
			"__B__ $& $$ b\n",
		);
	});

	it("lets declared literals through and reports every other leftover token", () => {
		const recipe = defineRecipe("app.ts", {
			markers: { NAME: marker.token },
			literals: ["__DEV__"],
		});

		const rendered = sourceOf({
			"app.ts": "if (__DEV__) log(__NAME__);\n",
		}).render(recipe, { NAME: "__OTHER__" });

		expect(leftoverMarkers(rendered, new Set(["__DEV__"]))).toEqual([
			"__OTHER__",
		]);
	});

	it("rejects a widened recipe and a value set that misses or adds a marker at compile time", () => {
		const recipe = defineRecipe("name.ts", { markers: { A: marker.token } });
		const widened: AnyRecipe = recipe;
		const source = sourceOf({ "name.ts": "__A__\n" });

		// @ts-expect-error a widened recipe has no checkable marker set
		expect(() => source.render(widened, {})).toThrow(
			"Recipe Value Missing: __A__ in name.ts",
		);

		// @ts-expect-error A is declared and missing
		expect(() => source.render(recipe, {})).toThrow(
			"Recipe Value Missing: __A__ in name.ts",
		);

		// @ts-expect-error B is not declared
		expect(source.render(recipe, { A: "a", B: "b" })).toBe("a\n");
	});

	it("rejects an optional marker declaration at compile time", () => {
		const markers: { A?: typeof marker.token } = { A: marker.token };
		// @ts-expect-error a marker declared optional could leave its value unrequired
		const recipe = defineRecipe("app.ts", { markers });
		expect(recipe.markers).toEqual({ A: marker.token });
	});

	it("rejects a widened member of a recipe union and an extra key in any value union member at compile time", () => {
		const recipe = defineRecipe("name.ts", { markers: { A: marker.token } });
		const widened: RecipeDefinition<"other.ts"> = defineRecipe("other.ts");
		const source = sourceOf({ "name.ts": "__A__\n", "other.ts": "" });
		const pick = (known: boolean): typeof recipe | typeof widened =>
			known ? recipe : widened;

		const values = (
			b: boolean,
		): { A: string; B: string } | { A: string; C: string } =>
			b ? { A: "a", B: "b" } : { A: "a", C: "c" };

		// @ts-expect-error one possible recipe has no checkable marker set
		expect(source.render(pick(true), { A: "a" })).toBe("a\n");

		// @ts-expect-error each possible value object carries an undeclared key
		expect(source.render(recipe, values(true))).toBe("a\n");
	});
});

describe("recipe compilation", () => {
	const recipe = defineRecipe("routes/route.ts", {
		markers: {
			SLUG: marker.token,
			CORS_IMPORT: marker.span("// __CORS_IMPORT__\n"),
		},
	});

	const render = (text: string) =>
		sourceOf({ "routes/route.ts": text }).render(recipe, {
			SLUG: "acme",
			CORS_IMPORT: "",
		});

	it("names the template and the new spelling of a renamed marker", () => {
		expect(() => render("// __CORS_IMPORT__\n__SLUGS__\n")).toThrow(
			"Recipe Marker Undeclared: __SLUGS__ in routes/route.ts",
		);
	});

	it("names the template and a declared marker deleted from it", () => {
		expect(() => render("// __CORS_IMPORT__\nacme\n")).toThrow(
			"Recipe Marker Missing: __SLUG__ in routes/route.ts",
		);
	});

	it("names the template and an undeclared marker added to it", () => {
		expect(() => render("// __CORS_IMPORT__\n__SLUG__ __EXTRA_2__\n")).toThrow(
			"Recipe Marker Undeclared: __EXTRA_2__ in routes/route.ts",
		);
	});

	it("rejects a span token found outside its carrier", () => {
		expect(() =>
			render("// __CORS_IMPORT__\n__SLUG__ __CORS_IMPORT__\n"),
		).toThrow(
			"Recipe Marker Invalid: __CORS_IMPORT__ in routes/route.ts: found outside its carrier",
		);
	});

	it("names the template and the count when one of several declared occurrences is deleted", () => {
		const repeated = defineRecipe("providers.tsx", {
			markers: { RPC_ID: marker.tokens(2) },
		});

		const source = sourceOf({ "providers.tsx": "__RPC_ID__ and trpc\n" });

		expect(() => source.render(repeated, { RPC_ID: "orpc" })).toThrow(
			"Recipe Marker Count: __RPC_ID__ in providers.tsx: expected 2, found 1",
		);
	});

	it("rejects malformed names, carriers without their own token, overlaps and absent literals", () => {
		const source = sourceOf({ "t.ts": "// __A____B__\n__C__\n" });

		expect(() =>
			source.renderLoose(
				defineRecipe("t.ts", { markers: { BAD__NAME: marker.token } }),
				{},
			),
		).toThrow(
			"Recipe Marker Invalid: __BAD__NAME__ in t.ts: name does not match the marker grammar",
		);

		expect(() =>
			source.renderLoose(
				defineRecipe("t.ts", {
					markers: { A: marker.span("// __A____B__\n"), B: marker.token },
				}),
				{},
			),
		).toThrow(
			"Recipe Marker Invalid: __A__ in t.ts: carrier must hold __A__ and no other marker",
		);

		expect(() =>
			source.renderLoose(
				defineRecipe("t.ts", {
					markers: {
						A: marker.span("// __A__"),
						B: marker.span("____B__\n"),
						C: marker.token,
					},
				}),
				{},
			),
		).toThrow("Recipe Marker Invalid: __B__ in t.ts: overlaps __A__");

		expect(() =>
			source.renderLoose(
				defineRecipe("t.ts", {
					markers: { A: marker.token, B: marker.token, C: marker.token },
					literals: ["__DEV__"],
				}),
				{},
			),
		).toThrow("Recipe Literal Missing: __DEV__ in t.ts");
	});
});

describe("template source verification", () => {
	const client = defineRecipe("client.ts");

	it("recompiles on every verification, so an edited file never passes on a stale compile", () => {
		const app = defineRecipe("app.ts", { markers: { A: marker.token } });
		let text = "__A__";
		const source = templateSource({ read: () => text, list: () => ["app.ts"] });

		source.verify([app]);
		text = "__RENAMED__";

		expect(() => source.verify([app])).toThrow(
			"Recipe Marker Undeclared: __RENAMED__ in app.ts",
		);
	});

	it("returns the claimed recipes and their literals", () => {
		const app = defineRecipe("app.ts", {
			markers: {},
			literals: ["__DEV__"],
		});

		const verified = sourceOf({
			"client.ts": "export {};\n",
			"app.ts": "__DEV__\n",
		}).verify([client, app, client]);

		expect(verified.recipes).toEqual([client, app]);
		expect([...verified.literals]).toEqual(["__DEV__"]);
	});

	it("rejects two recipes for one path, a missing file and an unclaimed file", () => {
		expect(() =>
			sourceOf({ "client.ts": "" }).verify([client, defineRecipe("client.ts")]),
		).toThrow("Recipe Duplicate: client.ts");

		expect(() => sourceOf({}).verify([client])).toThrow(
			"Recipe Template Missing: client.ts",
		);

		expect(() =>
			sourceOf({ "client.ts": "", "stray.ts": "" }).verify([client]),
		).toThrow("Recipe Template Unclaimed: stray.ts");
	});
});

describe("asset placement", () => {
	const files = {
		"client.ts": "export {};\n",
		"next.ts": "export {};\n",
		"tanstack.ts": "export {};\n",
	};

	const client = defineRecipe("client.ts");
	const next = defineRecipe("next.ts");
	const tanstack = defineRecipe("tanstack.ts");
	const recipes = [client, next, tanstack];

	const registry = (
		assets: ReadonlyArray<ReturnType<typeof defineAddonAssets>>,
		frameworks: ReadonlyArray<FrameworkDefinition> = [framework],
	) =>
		defineRegistry({
			frameworks,
			templates: [],
			addons: [],
			recipes,
			assets,
			templateSource: sourceOf(files),
		});

	it("verifies recipes and placement during registry construction", () => {
		const assets = defineAddonAssets({
			addon: "trpc",
			assets: [
				sharedAsset("client", {
					recipe: client,
					destination: inSourceRoot("trpc/client.ts"),
				}),
			],
		});

		expect(registry([assets]).assets).toEqual([assets]);
	});

	it("rejects an asset whose recipe the registry did not verify", () => {
		const assets = defineAddonAssets({
			addon: "trpc",
			assets: [
				sharedAsset("stray", {
					recipe: defineRecipe("stray.ts"),
					destination: inModule("stray.ts"),
				}),
			],
		});

		expect(() => registry([assets])).toThrow(
			"Recipe Unverified: stray.ts (trpc)",
		);
	});

	it("rejects duplicate destinations, unknown frameworks and unknown slots", () => {
		const shared = (addon: string) =>
			defineAddonAssets({
				addon,
				assets: [
					sharedAsset("client", {
						recipe: client,
						destination: inSourceRoot("client.ts"),
					}),
				],
			});

		expect(() => registry([shared("first"), shared("second")])).toThrow(
			"Recipe Destination Collision: src/client.ts for nextjs (second)",
		);

		expect(() =>
			registry([
				defineAddonAssets({
					addon: "trpc",
					assets: [
						variantAsset("server", {
							destination: inModule("server.ts"),
							variants: { unknown: next },
						}),
					],
				}),
			]),
		).toThrow("Recipe Framework Unknown: unknown (trpc)");

		expect(() =>
			registry([
				defineAddonAssets({
					addon: "trpc",
					assets: [slotAsset("auth", { variants: { nextjs: next } })],
				}),
			]),
		).toThrow("Recipe Slot Unknown: auth for nextjs (trpc)");
	});

	it("keeps disjoint framework variants and slot claims apart from literal destinations", () => {
		expect(() =>
			registry(
				[
					defineAddonAssets({
						addon: "trpc",
						assets: [
							variantAsset("next", {
								destination: inModule("server.ts"),
								variants: { nextjs: next },
							}),
							variantAsset("tanstack", {
								destination: inModule("server.ts"),
								variants: { "tanstack-start": tanstack },
							}),
							sharedAsset("literal", {
								recipe: client,
								destination: inModule("slot:trpc"),
							}),
							slotAsset("trpc", { variants: { nextjs: next } }),
						],
					}),
				],
				[framework, tanstackStart],
			),
		).not.toThrow();
	});

	it("renders slot assets to the framework slot and names missing variants and slots", () => {
		const route = slotAsset("trpc", { variants: { nextjs: next } });
		const server = variantAsset("server", {
			destination: inModule("server.ts"),
			variants: { "tanstack-start": tanstack },
		});

		const assets = defineAddonAssets({
			addon: "trpc",
			assets: [route, server],
		});

		const source = sourceOf(files);

		expect(
			renderAsset(assets, route, framework, {
				source,
				values: {},
				slots: { trpc: "app/api/trpc/[trpc]/route.ts" },
			}),
		).toEqual({
			destination: "app/api/trpc/[trpc]/route.ts",
			content: "export {};\n",
		});

		expect(() =>
			renderAsset(assets, server, framework, {
				source,
				values: {},
				slots: {},
			}),
		).toThrow("Recipe Variant Missing: server for nextjs (trpc)");

		expect(() =>
			renderAsset(assets, route, framework, {
				source,
				values: {},
				slots: {},
			}),
		).toThrow("Recipe Slot Missing: trpc for trpc (trpc)");
	});
});
