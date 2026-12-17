import { createHash, randomBytes } from "node:crypto";
import { appendFile, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { wranglerMinimumNode } from "@ryuugg/generators";
import { describe, expect, it } from "vitest";
import {
	cloudflareApiConfig,
	productionHonoConfig,
	productionNextWorkerConfig,
	productionWebAppsConfig,
	vercelApps,
	wranglerSchemaDigest,
} from "../smoke-configs";
import {
	commitFixture,
	createProject,
	expectInstallAndBuild,
	expectInstallBuildAndTypecheck,
	expectProductionInstall,
	expectRun,
	pathExists,
	readJson,
	runCommand,
	withScenarioWorkspace,
} from "../utils/harness";
import {
	bundleText,
	expectDrainingWorker,
	expectSchemaPush,
	expectServerOnlyCodeOutOfClientBundle,
	readGeneratedEnv,
	reservePort,
	scriptEnvironment,
	signUpSession,
	smokeDatabaseUrl,
	webAppsOf,
	withGeneratedServer,
	withWebApp,
} from "../utils/install-smoke";

describe.runIf(process.env.FORGE_SMOKE === "1")("install smoke", () => {
	it("serves shared Hono routes on Node and a local Cloudflare Worker", async () => {
		await withScenarioWorkspace("smoke-cloudflare", async (workspace) => {
			const root = workspace.projectRoot;
			const server = join(root, "apps/server");
			await createProject(workspace, cloudflareApiConfig);

			const canary = randomBytes(24).toString("hex");
			await appendFile(join(root, ".env"), `\nAUTH_SECRET=${canary}\n`);
			await appendFile(
				join(server, "src/app.ts"),
				'\napp.get("/custom", (c) => c.text("shared route"));\n',
			);

			const offline = {
				COREPACK_ENABLE_NETWORK: "0",
				pnpm_config_offline: "true",
				WRANGLER_SEND_METRICS: "false",
				HTTP_PROXY: "http://127.0.0.1:1",
				HTTPS_PROXY: "http://127.0.0.1:1",
				NO_PROXY: "localhost,127.0.0.1",
			};

			await expectInstallBuildAndTypecheck(
				workspace,
				"pnpm",
				undefined,
				offline,
			);

			const wrangler = join(server, "node_modules/wrangler");
			expect(await readJson(join(wrangler, "package.json"))).toMatchObject({
				engines: { node: `>=${wranglerMinimumNode}` },
			});

			const schema = await readFile(join(wrangler, "config-schema.json"));

			expect(createHash("sha256").update(schema).digest("hex")).toBe(
				wranglerSchemaDigest,
			);

			const output = join(workspace.workspaceRoot, "bundle");
			const check = await runCommand(
				"pnpm",
				["run", "deploy:worker", "--dry-run", "--outdir", output],
				{
					cwd: server,
					env: { ...offline, AUTH_SECRET: canary },
				},
			);

			expect(check.exitCode, check.stdout + check.stderr).toBe(0);

			await expectServerOnlyCodeOutOfClientBundle(
				{ server: join(server, "dist"), client: output },
				["@hono/node-server", "createEnv", "process.env"],
			);

			expect(await bundleText(output)).toContain("shared route");
			const artifacts = await readdir(output, {
				recursive: true,
				withFileTypes: true,
			});

			for (const file of artifacts) {
				if (!file.isFile()) continue;
				const data = await readFile(join(file.parentPath, file.name));
				expect(data.includes(canary), file.name).toBe(false);
			}

			expect(await bundleText(join(root, "apps/web/dist"))).not.toContain(
				canary,
			);

			const launches: ReadonlyArray<"start" | "preview:worker"> = [
				"start",
				"preview:worker",
			];

			for (const launch of launches) {
				const port = await reservePort();
				const origin = `http://127.0.0.1:${port}`;
				await withGeneratedServer(
					root,
					{ ...offline, PORT: String(port) },
					origin,
					async (output) => {
						const health = await fetch(`${origin}/`);
						expect(health.status, output()).toBe(200);
						expect(await health.json()).toEqual({ ok: true });

						const custom = await fetch(`${origin}/custom`);
						expect(custom.status, output()).toBe(200);
						expect(await custom.text()).toBe("shared route");
					},
					"server",
					launch,
				);
			}
		});
	}, 600_000);

	it.each(vercelApps)(
		"builds and starts apps/$name from its Vercel settings",
		async ({ name, config }) => {
			await withScenarioWorkspace("smoke-vercel", async (workspace) => {
				await createProject(workspace, config);
				await expectRun(workspace, "pnpm", ["install", "--ignore-scripts"]);
				await expectRun(workspace, "git", ["init", "-q"]);
				await commitFixture(workspace);

				const checkout = join(workspace.workspaceRoot, "checkout");
				await expectRun(workspace, "git", [
					"checkout-index",
					"--all",
					`--prefix=${checkout}/`,
				]);

				expect(await pathExists(join(checkout, ".env"))).toBe(false);
				expect(await pathExists(join(checkout, "node_modules"))).toBe(false);

				const app = {
					root: `apps/${name}`,
					framework: "nextjs",
					port: 3000,
					primary: true,
				};

				const cwd = join(checkout, app.root);
				const origin = `http://localhost:${app.port}`;
				const settings = await readJson<{
					installCommand: string;
					buildCommand: string;
				}>(join(cwd, "vercel.json"));

				const env = scriptEnvironment(
					"authentication" in config
						? {
								APP_ORIGIN: origin,
								AUTH_SECRET: randomBytes(32).toString("hex"),
								DATABASE_URL: smokeDatabaseUrl(),
								DATABASE_DIRECT_URL: smokeDatabaseUrl(),
							}
						: {},
				);

				if (config.addons.includes("production-check")) {
					const check = await runCommand(
						"node",
						["scripts/check-production.mjs"],
						{ cwd: checkout, env },
					);

					expect(check.exitCode, check.stdout + check.stderr).toBe(0);
				}

				for (const command of [
					settings.installCommand,
					settings.buildCommand,
				]) {
					const [binary, ...args] = command.split(" ");
					if (binary !== "pnpm")
						throw new Error(`Unexpected Vercel Command: ${command}`);

					const result = await runCommand(binary, args, { cwd, env });
					expect(result.exitCode, result.stdout + result.stderr).toBe(0);
				}

				await withWebApp(
					checkout,
					app,
					async (output) => {
						const response = await fetch(`${origin}/`);
						expect(response.status, output()).toBe(200);

						if ("authentication" in config) {
							const session = await fetch(`${origin}/api/auth/get-session`);
							expect(session.status, output()).toBe(200);
							expect(await session.json()).toBeNull();
						}
					},
					env,
				);
			});
		},
		600_000,
	);

	it("starts Hono after a production install with routes and Lefthook", async () => {
		await withScenarioWorkspace("smoke-production-hono", async (workspace) => {
			await createProject(workspace, {
				...productionHonoConfig,
				addons: [...productionHonoConfig.addons, "redis-cache"],
			});

			const git = await runCommand("git", ["init", "-q"], {
				cwd: workspace.projectRoot,
			});

			expect(git.exitCode, git.stderr).toBe(0);

			await expectInstallAndBuild(workspace, "pnpm");
			await expectProductionInstall(workspace);

			const env = await readGeneratedEnv(workspace.projectRoot);
			env.REDIS_URL = "redis://127.0.0.1:1";
			const check = await runCommand("pnpm", ["check:production"], {
				cwd: workspace.projectRoot,
				env,
			});

			expect(check.exitCode, check.stderr).toBe(0);

			const origin = env.VITE_SERVER_URL;
			if (origin === undefined)
				throw new Error("Missing Server Origin: VITE_SERVER_URL");

			await withGeneratedServer(
				workspace.projectRoot,
				{ REDIS_URL: env.REDIS_URL },
				origin,
				async (output) => {
					const response = await fetch(`${origin}/`);
					expect(response.status, output()).toBe(200);
				},
				"server",
				"start",
			);
		});
	}, 600_000);

	it("starts both self hosted web apps after a production install", async () => {
		await withScenarioWorkspace(
			"smoke-production-web-apps",
			async (workspace) => {
				await createProject(workspace, productionWebAppsConfig);

				await expectInstallAndBuild(workspace, "pnpm");
				await expectProductionInstall(workspace);

				const apps = await webAppsOf(workspace.projectRoot);
				expect(apps).toHaveLength(2);

				for (const app of apps)
					await withWebApp(workspace.projectRoot, app, async (output) => {
						const origin = `http://localhost:${app.port}`;
						const response = await fetch(`${origin}/`);
						expect(response.status, output()).toBe(200);

						const html = await response.text();
						const link = /<link[^>]*rel="icon"[^>]*>/.exec(html)?.[0];
						const href = link && /href="([^"]+)"/.exec(link)?.[1];
						if (!href) throw new Error(`Missing Icon Link: ${app.root}`);

						const icon = await fetch(new URL(href, origin));
						expect(icon.status, output()).toBe(200);
						expect(icon.headers.get("content-type"), output()).toMatch(
							/^image\//,
						);
					});
			},
		);
	}, 600_000);

	it("authenticates Next.js and starts the worker after a production install", async () => {
		await withScenarioWorkspace(
			"smoke-production-next-worker",
			async (workspace) => {
				await createProject(workspace, productionNextWorkerConfig);

				await expectInstallAndBuild(workspace, "pnpm");
				await expectSchemaPush(workspace.projectRoot);
				await expectProductionInstall(workspace);

				const env = await readGeneratedEnv(workspace.projectRoot);
				const check = await runCommand("pnpm", ["check:production"], {
					cwd: workspace.projectRoot,
					env,
				});

				expect(check.exitCode, check.stderr).toBe(0);

				const origin = env.APP_ORIGIN;
				if (origin === undefined)
					throw new Error("Missing Web Origin: APP_ORIGIN");

				const apps = await webAppsOf(workspace.projectRoot);
				expect(apps).toHaveLength(1);

				for (const app of apps)
					await withWebApp(workspace.projectRoot, app, async (output) => {
						await signUpSession(
							origin,
							origin,
							"production@example.com",
							output,
						);
					});

				await expectDrainingWorker(workspace.projectRoot, "start");
			},
		);
	}, 600_000);
});
