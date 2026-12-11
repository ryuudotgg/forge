import { describe, it } from "vitest";
import {
	honoReactRouterConfig,
	honoReactRouterRpcs,
	orpcHonoClientConfig,
	orpcHonoClientWebs,
	orpcHonoHostConfig,
	orpcHonoHostWebs,
	orpcStandaloneCases,
	orpcStandaloneConfig,
} from "../smoke-configs";
import {
	createProject,
	expectInstallBuildAndTypecheck,
	withScenarioWorkspace,
} from "../utils/harness";
import {
	expectAuthBodyLimitOnServer,
	expectCredentialedGeneratedServer,
	expectOrpcBodyLimitOnServer,
	expectStandaloneOrpcRoute,
	injectOrpcContextProbe,
} from "../utils/install-smoke";

describe.runIf(process.env.FORGE_SMOKE === "1")("install smoke", () => {
	it.each(orpcHonoHostWebs)(
		"installs, builds, and typechecks %s with an oRPC Hono host",
		async (web) => {
			await withScenarioWorkspace(
				`smoke-orpc-hono-${web}`,
				async (workspace) => {
					await createProject(workspace, orpcHonoHostConfig(web));

					await expectInstallBuildAndTypecheck(workspace, "pnpm");
					await expectCredentialedGeneratedServer(workspace.projectRoot, {
						rpc: "orpc",
						webOrigin:
							web === "react-router"
								? "http://localhost:5173"
								: "http://localhost:3000",
					});

					await expectOrpcBodyLimitOnServer(workspace.projectRoot);
					await expectAuthBodyLimitOnServer(workspace.projectRoot);
				},
			);
		},
		600_000,
	);

	it.each(honoReactRouterRpcs)(
		"installs, builds, and typechecks react-router beside Hono with rpc %s",
		async (rpc) => {
			await withScenarioWorkspace(
				`smoke-hono-react-router-${rpc ?? "auth"}`,
				async (workspace) => {
					await createProject(workspace, honoReactRouterConfig(rpc));

					await expectInstallBuildAndTypecheck(workspace, "pnpm");

					if (rpc === "trpc")
						await expectCredentialedGeneratedServer(workspace.projectRoot, {
							webOrigin: "http://localhost:5173",
						});
				},
			);
		},
		600_000,
	);

	it.each(orpcStandaloneCases)(
		"installs, builds, and typechecks TanStack Router with an oRPC $backend host",
		async ({ backend, contextProbe }) => {
			await withScenarioWorkspace(
				`smoke-orpc-${backend}-spa`,
				async (workspace) => {
					await createProject(workspace, orpcStandaloneConfig(backend));

					if (contextProbe) await injectOrpcContextProbe(workspace.projectRoot);

					await expectInstallBuildAndTypecheck(workspace, "pnpm");
					await expectCredentialedGeneratedServer(workspace.projectRoot, {
						rpc: "orpc",
					});

					await expectStandaloneOrpcRoute(workspace.projectRoot, contextProbe);
					await expectAuthBodyLimitOnServer(workspace.projectRoot);
				},
			);
		},
		600_000,
	);

	it.each(orpcHonoClientWebs)(
		"installs, builds, and typechecks %s as an oRPC Hono client",
		async (web) => {
			await withScenarioWorkspace(
				`smoke-orpc-hono-${web}`,
				async (workspace) => {
					await createProject(workspace, orpcHonoClientConfig(web));

					await expectInstallBuildAndTypecheck(workspace, "pnpm");
					await expectCredentialedGeneratedServer(workspace.projectRoot, {
						rpc: "orpc",
					});
				},
			);
		},
		600_000,
	);
});
