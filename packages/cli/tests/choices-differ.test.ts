import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { CliVersion, CoreLive, Planner } from "@ryuugg/core";
import {
	authenticationProviders,
	authMethods,
	authPlugins,
	builtins,
	createKeys,
	type ForgeConfig,
	optionalAddons,
	platforms,
	probeWorkspaceCommandVersions,
	uiLibraries,
	webFrameworks,
	withWebAppPorts,
} from "@ryuugg/generators";
import { Effect, Layer, Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { options } from "../src/cli";
import { configSchema, ormIssue } from "../src/config/schema";
import type { Choices } from "../src/utils/choices";

function offered(table: Choices<string>): ReadonlyArray<string> {
	return table.ids.filter((id) => table.available(id));
}

function toggles(
	table: Choices<string>,
	anchor?: string,
): ReadonlyArray<ReadonlyArray<string>> {
	return [
		...(anchor === undefined ? [[]] : []),
		...offered(table).map((id) =>
			anchor === undefined || id === anchor ? [id] : [anchor, id],
		),
	];
}

const walks = new Map<string, ReadonlyArray<unknown>>([
	...Object.values(options).flatMap((option) =>
		option.choices === undefined || option.configKey === undefined
			? []
			: [[option.configKey, offered(option.choices)] as const],
	),
	["uiLibrary", offered(uiLibraries)],
	["platforms", toggles(platforms)],
	["authentication", [undefined, ...offered(authenticationProviders)]],
	["authMethods", toggles(authMethods, "google")],
	["authPlugins", toggles(authPlugins)],
	[
		"addons",
		toggles(optionalAddons).map((addons) => {
			if (addons.includes("github-deploy"))
				return ["github-ci", "vercel-web", ...addons];
			if (addons.includes("fly-api") || addons.includes("railway-api"))
				return ["docker-api", ...addons];

			return addons;
		}),
	],
	[
		"webApps",
		[
			[],
			...offered(webFrameworks).flatMap((framework) => [
				[{ name: "admin", framework }],
				[{ name: "admin", framework, client: true }],
			]),
		],
	],
]);

const freeText = ["name", "slug", "path", "webName"];

const unpaired = new Map([
	[
		"platforms",
		"Each platform needs its own framework key, so no valid config holds two different platform selections.",
	],
	[
		"desktop",
		"The Desktop platform is announced, so no config with a desktop framework is valid.",
	],
	['databaseProvider="turso"', "Turso is the only provider that hosts SQLite."],
]);

const exemptions = new Map([
	[
		"installDeps",
		"An action Forge runs after writing, not part of the project.",
	],
	["gitInit", "An action Forge runs after writing, not part of the project."],
	["catalogs", "The catalog mode is inert today and Forge/206 owns it."],
]);

const web: ForgeConfig = {
	name: "Acme",
	slug: "acme",
	runtime: "Node.js",
	packageManager: "pnpm",
	linter: "biome",
	platforms: ["web"],
	web: "nextjs",
	backend: "hono",
	rpc: "trpc",
	database: "postgresql",
	orm: "drizzle",
	databaseProvider: "neon",
	authentication: "better-auth",
	authMethods: ["email-password"],
	emailProvider: "resend",
	style: "tailwind",
	uiLibrary: "base-ui",
};

const { databaseProvider: _provider, ...withoutProvider } = web;

const { authentication: _auth, authMethods: _methods, ...withoutAuth } = web;
const authBases: ReadonlyArray<ForgeConfig> = [
	withoutAuth,
	{
		name: "Acme",
		slug: "acme",
		web: "nextjs",
		backend: "self",
		packageManager: "pnpm",
	},
];

const { rpc: _rpc, ...withoutRpc } = web;

const bases: ReadonlyArray<ForgeConfig> = [
	web,
	withoutProvider,
	{ ...withoutRpc, backend: "self" },
	{
		name: "Acme",
		slug: "acme",
		runtime: "Node.js",
		packageManager: "pnpm",
		web: "tanstack-router",
		backend: "hono",
		platforms: ["web"],
	},
	{
		...web,
		platforms: ["web", "mobile"],
		mobile: "expo",
		nativeStyleFramework: "nativewind",
	},
];

const commandVersions = {
	bun: "1.2.0",
	deno: "2.0.0",
	node: "24.24.0",
	npm: "10.0.0",
	pnpm: "10.0.0",
	yarn: "4.0.0",
};

const layer = CoreLive.pipe(
	Layer.provide(Layer.succeed(CliVersion, { version: "test-cli-version" })),
	Layer.provideMerge(NodeServices.layer),
);

function withSelection(base: ForgeConfig, key: string, value: unknown) {
	const config = value === undefined ? base : { ...base, [key]: value };
	const decoded = Schema.decodeUnknownResult(configSchema)(config);
	return Result.isSuccess(decoded) && !ormIssue(config) ? config : undefined;
}

const digests = new Map<string, Promise<string>>();
function digest(config: ForgeConfig): Promise<string> {
	const key = JSON.stringify(config);
	const cached = digests.get(key);
	if (cached !== undefined) return cached;

	const planned = planDigest(config);
	digests.set(key, planned);
	return planned;
}

async function planDigest(config: ForgeConfig): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "forge-choices-"));
	try {
		const plan = await Effect.runPromise(
			Effect.gen(function* () {
				const forgeConfig = withWebAppPorts(config);
				const versions = yield* probeWorkspaceCommandVersions(
					forgeConfig,
					commandVersions,
				);

				const planner = yield* Planner;
				return yield* planner.planCreate(
					directory,
					forgeConfig,
					builtins,
					versions,
				);
			}).pipe(Effect.provide(layer)),
		);

		const ids = Object.entries(plan.manifest.modules).flatMap(([id, module]) =>
			module.root === undefined ? [] : [[id, module.root] as const],
		);

		const files = plan.writes
			.map(({ path, content }) => {
				const withRoots = ids.reduce(
					(text, [id, root]) => text.replaceAll(id, root),
					content,
				);

				const normalized =
					basename(path) === ".env"
						? withRoots.replaceAll(/\b[0-9a-f]{64}\b/g, "<secret>")
						: withRoots;

				return `${path}\0${normalized}`;
			})
			.sort();

		return createHash("sha256").update(files.join("\0\0")).digest("hex");
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
}

describe("offered choices", () => {
	it("walks every accepted config key", () => {
		const classified = new Set([
			...walks.keys(),
			...freeText,
			...exemptions.keys(),
		]);

		expect([...classified].toSorted()).toEqual([...createKeys].toSorted());
	});

	it.each(bases)("plans one config to one digest", async (base) => {
		const first = await planDigest(base);
		const second = await planDigest({ ...base });
		expect(second).toBe(first);
	});

	for (const [key, values] of walks) {
		if (exemptions.has(key)) continue;

		it(`plans different projects for every pair of ${key} values`, async () => {
			const compared = new Set<string>();
			const same: Array<string> = [];
			for (const [index, left] of values.entries())
				for (const right of values.slice(index + 1)) {
					const fixtures = key === "authentication" ? authBases : bases;
					const shared = fixtures.flatMap((base) => {
						const leftConfig = withSelection(base, key, left);
						const rightConfig = withSelection(base, key, right);
						return leftConfig === undefined || rightConfig === undefined
							? []
							: [[leftConfig, rightConfig] as const];
					})[0];

					if (shared === undefined) continue;

					compared.add(JSON.stringify(left));
					compared.add(JSON.stringify(right));
					const [leftDigest, rightDigest] = await Promise.all(
						shared.map(digest),
					);

					if (leftDigest === rightDigest)
						same.push(`${JSON.stringify(left)} and ${JSON.stringify(right)}`);
				}

			expect(same).toEqual([]);

			const skipped = values
				.map((value) => JSON.stringify(value))
				.filter(
					(value) =>
						values.length > 1 &&
						!compared.has(value) &&
						!unpaired.has(key) &&
						!unpaired.has(`${key}=${value}`),
				);

			expect(skipped).toEqual([]);
		}, 120_000);
	}
});
