import { describe, expect, it } from "vitest";
import {
	productionHonoConfig,
	productionNextWorkerConfig,
	productionWebAppsConfig,
} from "../smoke-configs";
import {
	createProject,
	expectInstallAndBuild,
	expectProductionInstall,
	runCommand,
	withScenarioWorkspace,
} from "../utils/harness";
import {
	expectDrainingWorker,
	expectSchemaPush,
	readGeneratedEnv,
	signUpSession,
	webAppsOf,
	withGeneratedServer,
	withWebApp,
} from "../utils/install-smoke";

describe.runIf(process.env.FORGE_SMOKE === "1")("install smoke", () => {
	it("starts Hono after a production install with routes and Lefthook", async () => {
		await withScenarioWorkspace("smoke-production-hono", async (workspace) => {
			await createProject(workspace, productionHonoConfig);

			const git = await runCommand("git", ["init", "-q"], {
				cwd: workspace.projectRoot,
			});

			expect(git.exitCode, git.stderr).toBe(0);

			await expectInstallAndBuild(workspace, "pnpm");
			await expectProductionInstall(workspace);

			const env = await readGeneratedEnv(workspace.projectRoot);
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
				{},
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
