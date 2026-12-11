import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
	emptyVariables,
	type ForgeConfig,
	firstCommands,
	resolveForgeConfig,
	standaloneBackendDevPort,
	webAppInstances,
} from "../src";
import { readmeFile } from "../src/workspace/readme";
import { plannedProject } from "./planner-harness";

const minimal: ForgeConfig = {
	name: "tiny",
	slug: "tiny",
	platforms: ["web"],
	web: "nextjs",
};

const reference: ForgeConfig = {
	name: "acme",
	slug: "acme",
	platforms: ["web"],
	web: "tanstack-router",
	webName: "app",
	backend: "hono",
	rpc: "orpc",
	orm: "drizzle",
	database: "postgresql",
	authentication: "better-auth",
	authMethods: ["passkey", "email-otp"],
	authPlugins: ["organization"],
	emailProvider: "resend",
	style: "tailwind",
	linter: "oxc",
	addons: ["vitest", "github-ci", "lefthook", "commitlint"],
};

const frameworkNames: Readonly<Record<string, string>> = {
	nextjs: "Next.js",
	"tanstack-router": "TanStack Router",
};

type Plan = Awaited<ReturnType<typeof plannedProject>>;

function plannedText(plan: Plan, path: string) {
	return plan.writes.find((write) => write.path === path)?.content;
}

function readmeOf(plan: Plan) {
	const readme = plannedText(plan, "README.md");
	if (readme === undefined) throw new Error("Missing Planned README");
	return readme;
}

function section(readme: string, heading: string) {
	const start = readme.indexOf(`## ${heading}\n`);
	if (start === -1) return undefined;

	const next = readme.indexOf("\n## ", start + 1);
	return readme.slice(start, next === -1 ? undefined : next);
}

function numberedCommands(readme: string) {
	return [
		...(section(readme, "First commands") ?? "").matchAll(/^\d+\. `([^`]+)`/gm),
	].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));
}

function assignedNames(envExample: string) {
	return [...envExample.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)=/gm)].flatMap(
		(match) => (match[1] === undefined ? [] : [match[1]]),
	);
}

function absentFeatures(config: ForgeConfig, plan: Plan) {
	const features = [
		{
			present: config.orm !== undefined,
			words: ["database", "packages/db", "push"],
		},
		{
			present: plannedText(plan, ".env.example") !== undefined,
			words: ["Environment", ".env"],
		},
		{ present: config.addons?.includes("vitest") === true, words: ["test"] },
		{
			present: config.linter !== undefined,
			words: ["lint", "`pnpm check`", "`pnpm check:fix`"],
		},
		{ present: config.backend !== undefined, words: ["Hono", "server"] },
		{ present: config.authentication !== undefined, words: ["AUTH_"] },
		{ present: config.emailProvider !== undefined, words: ["EMAIL", "email"] },
	];

	return features.flatMap(({ present, words }) => (present ? [] : words));
}

describe.each([
	{ label: "minimal", config: minimal },
	{ label: "reference", config: reference },
])("README for the $label config", ({ config }) => {
	it("lists every app with its path and local URL", async () => {
		const plan = await plannedProject(config);
		const apps = section(readmeOf(plan), "Apps") ?? "";

		const appRoots = Object.values(plan.manifest.modules).flatMap((module) =>
			module.root?.startsWith("apps/") === true ? [module.root] : [],
		);

		expect(appRoots.length).toBeGreaterThan(0);
		for (const root of appRoots) expect(apps).toContain(`\`${root}\``);

		for (const instance of webAppInstances(resolveForgeConfig(config)))
			expect(apps).toContain(
				`\`${instance.root}\` runs ${frameworkNames[instance.framework]} at http://localhost:${instance.port}.`,
			);

		if (config.backend === "hono")
			expect(apps).toContain(
				`\`apps/server\` runs Hono at http://localhost:${standaloneBackendDevPort}.`,
			);
	});

	it("lists every package with its path and name", async () => {
		const plan = await plannedProject(config);
		const packages = section(readmeOf(plan), "Packages");

		const packageRoots = Object.values(plan.manifest.modules).flatMap(
			(module) =>
				module.root?.startsWith("packages/") === true ? [module.root] : [],
		);

		if (packageRoots.length === 0) {
			expect(packages).toBeUndefined();
			return;
		}

		for (const root of packageRoots)
			expect(packages).toContain(
				`\`${root}\` holds \`@${config.slug}/${root.slice("packages/".length)}\`.`,
			);
	});

	it("names exactly the variables .env.example leaves empty", async () => {
		const plan = await plannedProject(config);
		const readme = readmeOf(plan);
		const envExample = plannedText(plan, ".env.example");
		if (envExample === undefined) {
			expect(section(readme, "Environment")).toBeUndefined();
			return;
		}

		const empty = emptyVariables(envExample).map((variable) => variable.name);
		expect(empty).toEqual([
			"EMAIL_FROM",
			"RESEND_API_KEY",
			"AUTH_SECRET",
			"AUTH_COOKIE_DOMAIN",
			"AUTH_TRUSTED_PROXIES",
			"AUTH_CLIENT_IP_HEADER",
		]);

		const environment = section(readme, "Environment") ?? "";
		for (const name of assignedNames(envExample))
			expect(environment.includes(`- \`${name}\``)).toBe(empty.includes(name));
	});

	it("numbers the first commands in the order the outro quotes them", async () => {
		const plan = await plannedProject(config);
		const commands = numberedCommands(readmeOf(plan));

		expect(commands).toEqual(
			firstCommands(resolveForgeConfig(config)).map((entry) => entry.command),
		);

		expect(commands).toEqual(
			config.orm === undefined
				? ["pnpm install", "pnpm dev"]
				: [
						"pnpm install",
						`pnpm --filter @${config.slug}/db run push`,
						"pnpm dev",
					],
		);
	});

	it("names no feature the config lacks", async () => {
		const plan = await plannedProject(config);
		const readme = readmeOf(plan);
		for (const word of absentFeatures(config, plan))
			expect(readme, word).not.toContain(word);
	});

	it("is a starter file the root addon owns", async () => {
		const plan = await plannedProject(config);
		const write = plan.writes.find((file) => file.path === "README.md");

		expect(write?.update).toBe("starter");
		expect(plan.lockfile.artifacts["project:file:README.md"]).toMatchObject({
			definitionIds: ["root"],
			update: "starter",
		});
	});
});

describe("README commands", () => {
	const nextTailwind: ForgeConfig = {
		name: "kit",
		slug: "kit",
		platforms: ["web"],
		web: "nextjs",
		style: "tailwind",
	};

	it("gains the test command when Vitest joins the project", async () => {
		const before = readmeOf(await plannedProject(nextTailwind));
		const after = readmeOf(
			await plannedProject({ ...nextTailwind, addons: ["vitest"] }),
		);

		expect(before).not.toContain("pnpm test");
		expect(section(after, "Other commands")).toContain(
			"- `pnpm test` runs the tests.",
		);
	});

	it("speaks the chosen package manager", () => {
		expect(
			firstCommands(
				resolveForgeConfig({
					orm: "prisma",
					packageManager: "npm",
					slug: "shop",
				}),
			),
		).toEqual([
			{ kind: "install", command: "npm install" },
			{ kind: "database", command: "npm run push --prefix packages/db" },
			{ kind: "dev", command: "npm run dev" },
		]);
	});

	it("names the database URL variable the push reads", async () => {
		const readme = readmeOf(
			await plannedProject({
				...reference,
				databaseProvider: "neon",
			}),
		);

		expect(section(readme, "First commands")).toContain(
			"`pnpm --filter @acme/db run push` pushes the schema in `packages/db` to the database `DATABASE_URL` and `DATABASE_DIRECT_URL` in `.env` point at, so set them to a running database first.",
		);
	});

	it("calls a local SQLite push a file, not a server", async () => {
		const readme = readmeOf(
			await plannedProject({ ...minimal, orm: "drizzle", database: "sqlite" }),
		);

		expect(section(readme, "First commands")).toContain(
			"`pnpm --filter @tiny/db run push` creates the tables in the project's local SQLite database.",
		);
	});

	it("leaves the push out where it would only reach Prisma's scratch file on Turso", () => {
		expect(
			firstCommands(
				resolveForgeConfig({
					database: "sqlite",
					databaseProvider: "turso",
					orm: "prisma",
					slug: "edge",
				}),
			).map((entry) => entry.kind),
		).toEqual(["install", "dev"]);

		expect(
			firstCommands(
				resolveForgeConfig({
					database: "sqlite",
					databaseProvider: "turso",
					orm: "drizzle",
					slug: "edge",
				}),
			).map((entry) => entry.kind),
		).toEqual(["install", "database", "dev"]);
	});

	it("drops the install once dependencies are installed", () => {
		expect(
			firstCommands(resolveForgeConfig({ slug: "tiny" }), {
				dependenciesInstalled: true,
			}),
		).toEqual([{ kind: "dev", command: "pnpm dev" }]);
	});
});

describe("README rendering", () => {
	it("fails with a generator error when a planned package.json is not JSON", async () => {
		const error = await Effect.runPromise(
			Effect.flip(
				readmeFile(resolveForgeConfig(minimal), []).render({
					files: new Map([["package.json", "{"]]),
					modules: [],
				}),
			),
		);

		expect(error).toMatchObject({
			path: "package.json",
			message:
				"package.json isn't a valid package.json, so the root addon can't write README.md.",
		});
	});
});

describe("empty variables", () => {
	it("reads a long padded note in linear time", () => {
		const padded = `A=""#${" ".repeat(200_000)}note`;
		const started = performance.now();

		expect(emptyVariables(padded)).toEqual([{ name: "A", note: "note" }]);
		expect(performance.now() - started).toBeLessThan(500);
	});

	it("reads a generator directive with no space after the hash", () => {
		expect(
			emptyVariables(["#@use  pnpm dlx make-secret", 'SECRET=""'].join("\n")),
		).toEqual([{ name: "SECRET", use: "pnpm dlx make-secret" }]);
	});

	it("reads quoted and bare empties with their notes and generators", () => {
		expect(
			emptyVariables(
				[
					"# Auth",
					"# @use pnpm dlx @better-auth/cli secret",
					'AUTH_SECRET=""',
					"BARE=",
					"SINGLE='' # stays empty locally",
					'FILLED="http://localhost:3000"',
					'PLACEHOLDER="postgresql://user:password@host:5432/db"',
				].join("\n"),
			),
		).toEqual([
			{ name: "AUTH_SECRET", use: "pnpm dlx @better-auth/cli secret" },
			{ name: "BARE" },
			{ name: "SINGLE", note: "stays empty locally" },
		]);
	});
});
