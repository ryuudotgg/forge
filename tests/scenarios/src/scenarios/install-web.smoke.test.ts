import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	honoSecondaryWebAppConfig,
	minimalConfig,
	namedPrimaryConfig,
	reactRouterConfig,
	secondaryAppCases,
	secondaryAppConfig,
	tanstackRouterWorkerConfig,
	tanstackStartConfig,
} from "../smoke-configs";
import {
	createCanonicalProject,
	createProject,
	expectInstallBuildAndTypecheck,
	expectRun,
	pathExists,
	withScenarioWorkspace,
} from "../utils/harness";
import {
	expectClientIpRateLimit,
	expectDrainingWorker,
} from "../utils/install-smoke";

describe.runIf(process.env.FORGE_SMOKE === "1")("install smoke", () => {
	it("installs, checks, builds, and typechecks the canonical default", async () => {
		await withScenarioWorkspace("smoke-canonical", async (workspace) => {
			await createCanonicalProject(workspace);
			await expectRun(workspace, "git", ["init", "-q"]);
			await expectInstallBuildAndTypecheck(workspace, "pnpm");
		});
	}, 600_000);

	it("installs, builds, and typechecks the minimal config", async () => {
		await withScenarioWorkspace("smoke-minimal", async (workspace) => {
			await createProject(workspace, minimalConfig);

			expect(await pathExists(join(workspace.projectRoot, "packages/ui"))).toBe(
				false,
			);

			await expectInstallBuildAndTypecheck(workspace, "pnpm");
		});
	}, 600_000);

	it("installs, builds, and typechecks a named primary with a Next.js secondary", async () => {
		await withScenarioWorkspace("smoke-primary-web-name", async (workspace) => {
			await createProject(workspace, namedPrimaryConfig);

			expect(await pathExists(join(workspace.projectRoot, "apps/vault"))).toBe(
				true,
			);

			expect(await pathExists(join(workspace.projectRoot, "apps/web"))).toBe(
				false,
			);

			await expectInstallBuildAndTypecheck(workspace, "pnpm");
		});
	}, 600_000);

	it.each(secondaryAppCases)(
		"installs, builds, and typechecks $primary with a $secondary secondary app",
		async (row) => {
			const { primary, secondary } = row;

			await withScenarioWorkspace(
				`smoke-secondary-${primary}-${secondary}`,
				async (workspace) => {
					await createProject(workspace, secondaryAppConfig(row));

					await expectInstallBuildAndTypecheck(workspace, "pnpm");

					if (primary === "tanstack-start")
						await expectClientIpRateLimit(
							workspace.projectRoot,
							"tanstack-start",
						);
				},
			);
		},
		600_000,
	);

	it("installs, builds, and typechecks secondary web apps with a Hono host", async () => {
		await withScenarioWorkspace(
			"smoke-secondary-web-app",
			async (workspace) => {
				await createProject(workspace, honoSecondaryWebAppConfig);
				await expectInstallBuildAndTypecheck(workspace, "pnpm");
			},
		);
	}, 600_000);

	it("installs, builds, and typechecks a full TanStack Start project", async () => {
		await withScenarioWorkspace("smoke-tanstack-start", async (workspace) => {
			await createProject(workspace, tanstackStartConfig);
			await expectInstallBuildAndTypecheck(workspace, "pnpm");
		});
	}, 600_000);

	it("installs, builds, and typechecks a TanStack Router SPA with a worker", async () => {
		await withScenarioWorkspace("smoke-tanstack-router", async (workspace) => {
			await createProject(workspace, tanstackRouterWorkerConfig);
			await expectInstallBuildAndTypecheck(workspace, "pnpm");
			await expectDrainingWorker(workspace.projectRoot);
		});
	}, 600_000);

	it("installs, builds, and typechecks a full React Router project", async () => {
		await withScenarioWorkspace("smoke-react-router", async (workspace) => {
			await createProject(workspace, reactRouterConfig);
			await expectInstallBuildAndTypecheck(workspace, "pnpm");
		});
	}, 600_000);
});
