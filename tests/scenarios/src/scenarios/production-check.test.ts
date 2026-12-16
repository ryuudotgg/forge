import { appendFile, readFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { describe, expect, it } from "vitest";
import {
	productionHonoConfig,
	productionNextWorkerConfig,
} from "../smoke-configs";
import {
	addAddon,
	createProject,
	pathExists,
	projectTree,
	readJson,
	removeAddon,
	runCommand,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const plain = {
	name: "plain",
	web: "nextjs",
	backend: "self",
	authentication: "none",
	database: "none",
	orm: "none",
	rpc: "none",
	addons: ["production-check"],
};

const sentinel = "private-sentinel";
const valid = {
	APP_ORIGIN: "https://api.example.com",
	AUTH_SECRET: sentinel.repeat(2),
	DATABASE_URL: "file:./production.db",
};

async function check(
	root: string,
	env: NodeJS.ProcessEnv,
	...failures: string[]
) {
	const result = await runCommand("pnpm", ["check:production"], {
		cwd: root,
		env: {
			CI: "1",
			pnpm_config_offline: "true",
			NODE_ENV: "development",
			WEB_URL: undefined,
			WORKER_SECRET: undefined,
			AUTH_SECRET: undefined,
			APP_ORIGIN: undefined,
			DATABASE_URL: undefined,
			VITE_SERVER_URL: undefined,
			NEXT_PUBLIC_SERVER_URL: undefined,
			...env,
		},
	});

	const output = result.stdout + result.stderr;
	expect(output).not.toContain(sentinel);
	expect(result.exitCode, output).toBe(failures.length ? 1 : 0);
	for (const failure of failures) expect(output).toContain(failure);
}

describe("production-check", () => {
	it("checks the WorkOS callback and credentials by key on the named app", async () => {
		await withScenarioWorkspace("check-workos", async (workspace) => {
			await createProject(workspace, {
				...plain,
				webName: "store",
				authentication: "workos",
			});

			const env = {
				WORKOS_CLIENT_ID: "client_test",
				WORKOS_COOKIE_PASSWORD: sentinel.repeat(2),
				NEXT_PUBLIC_WORKOS_REDIRECT_URI: "https://store.example.com/callback",
			};

			await check(workspace.projectRoot, env);
			await check(
				workspace.projectRoot,
				{
					WORKOS_CLIENT_ID: undefined,
					WORKOS_COOKIE_PASSWORD: sentinel,
					NEXT_PUBLIC_WORKOS_REDIRECT_URI: `https://store.example.com/${sentinel}?next=/callback`,
				},
				"store: WORKOS_CLIENT_ID",
				"store: WORKOS_COOKIE_PASSWORD",
				"store: NEXT_PUBLIC_WORKOS_REDIRECT_URI",
			);
		});
	});

	it("reports every affected Hono module under CI without reading local values", async () => {
		await withScenarioWorkspace("check-hono", async (workspace) => {
			await createProject(workspace, productionHonoConfig);
			const root = workspace.projectRoot;
			const before = await projectTree(root);
			const env = {
				...valid,
				WEB_URL: "https://web.example.com",
				VITE_SERVER_URL: valid.APP_ORIGIN,
			};

			await check(root, env);
			await check(root, {
				...env,
				APP_ORIGIN: "\u00a0https://api.example.com",
				DATABASE_URL: "file:./nested/app.db",
			});

			await check(
				root,
				{
					...env,
					APP_ORIGIN: "ftp://example.com",
					VITE_SERVER_URL: "ftp://example.com",
					DATABASE_URL: "file:../app.db",
				},
				"auth: APP_ORIGIN",
				"web: VITE_SERVER_URL",
				"db: DATABASE_URL",
			);

			await check(
				root,
				{
					...env,
					WEB_URL: undefined,
					VITE_SERVER_URL: undefined,
					AUTH_SECRET: `  ${valid.AUTH_SECRET.slice(0, 31)}  `,
					APP_ORIGIN: sentinel,
					DATABASE_URL: "",
				},
				"server: WEB_URL",
				"web: VITE_SERVER_URL",
				"auth: WEB_URL",
				"auth: AUTH_SECRET",
				"auth: APP_ORIGIN",
				"db: DATABASE_URL",
			);

			await check(
				root,
				{ ...env, WEB_URL: "https://web.example.com/,ftp://example.com" },
				"server: WEB_URL",
			);

			expect(await projectTree(root)).toEqual(before);
			expect(await pathExists(join(root, "node_modules"))).toBe(false);
		});
	});

	it("checks the self-hosted worker without requiring server or client URLs", async () => {
		await withScenarioWorkspace("check-next", async (workspace) => {
			await createProject(workspace, productionNextWorkerConfig);
			const root = workspace.projectRoot;
			const before = await projectTree(root);
			await check(root, { ...valid, WORKER_SECRET: sentinel });
			await check(root, valid, "worker: WORKER_SECRET");

			const outside = await runCommand(
				"node",
				[join(root, "scripts/check-production.mjs")],
				{
					cwd: parse(root).root,
					env: {
						...valid,
						WORKER_SECRET: sentinel,
						DATABASE_URL: "file:../app.db",
					},
				},
			);

			expect(outside.stdout + outside.stderr).not.toContain(sentinel);
			expect(outside.exitCode).toBe(1);
			expect(outside.stderr).toContain("db: DATABASE_URL");

			await check(
				root,
				{ ...valid, WORKER_SECRET: sentinel, DATABASE_URL: "file:../app.db" },
				"db: DATABASE_URL",
			);

			await check(
				root,
				{
					...valid,
					AUTH_SECRET: sentinel,
					APP_ORIGIN: sentinel,
					WORKER_SECRET: sentinel,
				},
				"auth: AUTH_SECRET",
				"auth: APP_ORIGIN",
			);

			expect(await projectTree(root)).toEqual(before);
		});
	});

	it("documents a direct Node check on Bun even with a populated local environment", async () => {
		await withScenarioWorkspace("check-bun", async (workspace) => {
			await createProject(workspace, {
				...plain,
				packageManager: "Bun",
				addons: ["production-check", "worker"],
			});

			const root = workspace.projectRoot;
			expect(await readFile(join(root, "README.md"), "utf8")).toContain(
				"`node scripts/check-production.mjs`",
			);

			expect(await readFile(join(root, ".env"), "utf8")).toMatch(
				/WORKER_SECRET=".+"/,
			);

			const result = await runCommand(
				"node",
				["scripts/check-production.mjs"],
				{ cwd: root, env: { WORKER_SECRET: undefined } },
			);

			expect(result.exitCode).toBe(1);
			expect(result.stderr).toContain("worker: WORKER_SECRET");
		});
	});

	it.each([
		{ authMethods: ["email-otp"] },
		{ authMethods: ["email-password"], authPlugins: ["organization"] },
	])("requires delivery credentials for %j", async (auth) => {
		await withScenarioWorkspace("check-email", async (workspace) => {
			await createProject(workspace, {
				...productionNextWorkerConfig,
				...auth,
				emailProvider: "postmark",
			});

			const env = {
				...valid,
				WORKER_SECRET: sentinel,
				EMAIL_FROM: "sender@example.com",
				POSTMARK_SERVER_TOKEN: sentinel,
			};

			await check(workspace.projectRoot, env);
			await check(
				workspace.projectRoot,
				{ ...env, EMAIL_FROM: " ", POSTMARK_SERVER_TOKEN: undefined },
				"email: EMAIL_FROM",
				"email: POSTMARK_SERVER_TOKEN",
			);
		});
	});

	it("accepts an empty environment for plain Next.js", async () => {
		await withScenarioWorkspace("check-plain", async (workspace) => {
			await createProject(workspace, plain);
			await check(workspace.projectRoot, {});
		});
	});

	it("uses the selected provider and accepts empty optional Polar settings", async () => {
		await withScenarioWorkspace("check-provider", async (workspace) => {
			await createProject(workspace, {
				...productionHonoConfig,
				web: "nextjs",
				webName: "store",
				authPlugins: ["polar"],
				databaseProvider: "turso",
			});

			const env = {
				...valid,
				DATABASE_URL: undefined,
				TURSO_DATABASE_URL: "libsql://db.example.com",
				TURSO_AUTH_TOKEN: sentinel,
				WEB_URL: "https://store.example.com",
				NEXT_PUBLIC_SERVER_URL: valid.APP_ORIGIN,
				POLAR_ACCESS_TOKEN: "",
				POLAR_WEBHOOK_SECRET: "",
				POLAR_SERVER: "",
			};

			await check(workspace.projectRoot, env);
			await check(
				workspace.projectRoot,
				{
					...env,
					TURSO_DATABASE_URL: sentinel,
					TURSO_AUTH_TOKEN: "",
					NEXT_PUBLIC_SERVER_URL: undefined,
				},
				"db: TURSO_DATABASE_URL",
				"db: TURSO_AUTH_TOKEN",
				"store: NEXT_PUBLIC_SERVER_URL",
			);
		});
	});

	it("checks Redis settings only while installed and preserves local credentials", async () => {
		await withScenarioWorkspace("check-redis", async (workspace) => {
			await createProject(workspace, {
				...plain,
				web: "tanstack-router",
				backend: "hono",
			});
			const root = workspace.projectRoot;
			const read = (path: string) => readFile(join(root, path), "utf8");
			const env = {
				WEB_URL: "https://web.example.com",
				VITE_SERVER_URL: valid.APP_ORIGIN,
				REDIS_URL: undefined,
			};

			const url = `redis://:${sentinel}@127.0.0.1:6379/2`;
			await appendFile(join(root, ".env"), `\nREDIS_URL="${url}"\n`);
			const local = await read(".env");
			const original = await read("apps/server/src/index.ts");
			const routes = await read("apps/server/src/app.ts");
			expect(await read("apps/server/package.json")).not.toContain("redis");
			expect(original).not.toContain("cache");
			await check(root, env);

			const added = await addAddon(root, "redis-cache");
			expect(added.stdout + added.stderr).not.toContain(sentinel);
			expect(await read(".env.example")).toContain('REDIS_URL=""');
			expect(await read("apps/server/package.json")).toContain('"redis"');
			expect(await read("apps/web/package.json")).not.toContain("redis");
			expect(await read("apps/web/env.ts")).not.toContain("REDIS_URL");
			expect(await read("apps/server/src/app.ts")).toBe(routes);
			expect(await read("apps/server/src/cache.ts")).toContain('from "redis"');
			expect(
				await pathExists(join(root, "apps/server/src/cache-example.ts")),
			).toBe(true);

			await check(root, env, "server: REDIS_URL is missing");
			for (const invalid of [
				`https://${sentinel}`,
				`redis:///${sentinel}`,
				`${url}bad`,
				`redis://:%xy@${sentinel}`,
			])
				await check(
					root,
					{ ...env, REDIS_URL: invalid },
					"server: REDIS_URL is invalid",
				);

			await check(root, { ...env, REDIS_URL: url });
			await updateProject(root);
			const updated = await projectTree(root);
			await updateProject(root);
			expect(await projectTree(root)).toEqual(updated);
			await check(root, {
				...env,
				REDIS_URL: `rediss://user:${sentinel}@example.org`,
			});

			const removed = await removeAddon(root, "redis-cache");
			expect(removed.stdout + removed.stderr).not.toContain(sentinel);
			expect(await read(".env")).toBe(local);
			expect(await read(".env.example")).not.toContain("REDIS_URL");
			expect(await read("apps/server/src/index.ts")).toBe(original);
			expect(await pathExists(join(root, "apps/server/src/cache.ts"))).toBe(
				false,
			);
			expect(await read("apps/server/package.json")).not.toContain("redis");
			expect(await read("pnpm-workspace.yaml")).not.toContain("redis:");
			expect(
				await pathExists(join(root, "apps/server/src/cache-example.ts")),
			).toBe(false);
			await check(root, env);
		});
	});

	it("tracks worker changes and preserves user scripts and dependency refresh", async () => {
		await withScenarioWorkspace("check-lifecycle", async (workspace) => {
			await createProject(workspace, { ...plain, addons: ["github-updates"] });
			const root = workspace.projectRoot;
			const pkg = join(root, "package.json");
			const manifest = () => readJson<{ scripts: Record<string, string> }>(pkg);

			const original = await manifest();
			expect(original.scripts["check:production"]).toBeUndefined();
			original.scripts.custom = "node custom.mjs";
			await writeJson(pkg, original);

			const workflow = () =>
				readFile(join(root, ".github/workflows/forge-update.yml"), "utf8");

			const refresh = await workflow();
			const pnpm = () => readFile(join(root, "pnpm-workspace.yaml"), "utf8");
			const before = await pnpm();

			await addAddon(root, "production-check");
			await check(root, {});
			expect(await readFile(join(root, "README.md"), "utf8")).toContain(
				"automatic pnpm version switching",
			);

			await addAddon(root, "worker");
			await check(root, {}, "worker: WORKER_SECRET");
			expect((await manifest()).scripts).toEqual({
				...original.scripts,
				"check:production": expect.any(String),
			});

			await updateProject(root);
			await check(root, { WORKER_SECRET: sentinel });

			const updated = await projectTree(root);
			await updateProject(root);
			expect(await projectTree(root)).toEqual(updated);
			expect(await workflow()).toBe(refresh);

			await removeAddon(root, "worker");
			await check(root, {});
			await removeAddon(root, "production-check");
			expect((await manifest()).scripts).toEqual(original.scripts);
			expect(await pnpm()).toBe(before);
			expect(await pathExists(join(root, "scripts/production-env.json"))).toBe(
				false,
			);

			expect(await pathExists(join(root, "scripts/check-production.mjs"))).toBe(
				false,
			);
		});
	});

	it.each([
		{ web: "react-router", backend: "hono" },
		{ backend: "express" },
		{ webApps: [{ name: "admin", framework: "nextjs" }] },
	])("refuses unsupported projects before writing %j", async (config) => {
		await withScenarioWorkspace("check-refused", async (workspace) => {
			await expect(
				createProject(workspace, { ...plain, ...config }),
			).rejects.toThrow(/production-check supports/);

			expect(await projectTree(workspace.projectRoot)).toEqual({});
		});
	});
});
