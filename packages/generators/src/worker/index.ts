import {
	defineAddon,
	ensureAppModule,
	ensuredModuleTarget,
	leafTextFile,
	projectTarget,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceScripts,
} from "@ryuugg/core";
import { hasAddon } from "../config";
import { envFileLine } from "../data/providers";
import { deps } from "../deps";
import { pmRun } from "../pm";
import { catalogued } from "../registry/types";
import { serverField, workerSecret } from "../required-env";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { typesNodeRef } from "../versions";
import { workerRecipes } from "./templates";

function generateWorkerSecret() {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
}

const worker = defineAddon<ResolvedForgeConfig, "worker">({
	id: "worker",
	name: "Worker",
	version: "0.1.0",
	category: "workspace",
	exclusive: true,
	dependencies: [{ id: "typescript", type: "addon" }],
	targetMode: "single",
	when: (config) => hasAddon(config, "worker"),
	contribute: ({ commandVersions, config }) => {
		const slug = config.slug;
		const pm = config.pm;
		return [
			ensureAppModule("worker", "apps/worker", {
				framework: "hono",
				template: { id: "worker", version: 1 },
				slots: {},
			}),
			surfaceJson(ensuredModuleTarget("worker"), "packageJson", {
				name: `@${slug}/worker`,
				version: "0.1.0",
				private: true,
				type: "module",
			}),
			surfaceJson(ensuredModuleTarget("worker"), "tsconfig", {
				extends: `@${slug}/tsconfig/hono.json`,
				compilerOptions: {
					paths: { "@/*": ["./src/*"] },
				},
				include: ["src"],
				exclude: ["node_modules", "dist"],
			}),
			surfaceDependencies(ensuredModuleTarget("worker"), "packageJson", [
				{ ...deps.honoNodeServer, type: "dependencies" },
				{ ...deps.hono, type: "dependencies" },
				{ ...deps.t3OssEnvCore, type: "dependencies" },
				{ ...deps.zod, type: "dependencies" },
				{
					name: `@${slug}/tsconfig`,
					version: "workspace:*",
					type: "devDependencies",
				},
				{ ...deps.dotenvCli, type: "dependencies" },
				{ ...deps.tsdown, type: "devDependencies" },
				{ ...deps.tsx, type: "devDependencies" },
				{ ...typesNodeRef(commandVersions), type: "devDependencies" },
				{ ...deps.typescript, type: "devDependencies" },
			]),
			surfaceScripts(ensuredModuleTarget("worker"), "packageJson", {
				build: pmRun(pm, "with-env", "tsdown"),
				dev: pmRun(pm, "with-env", "tsx watch src/index.ts"),
				start: pmRun(pm, "with-env", "node dist/index.js"),
				typecheck: "tsc --noEmit",
				"with-env": "dotenv -e ../../.env --",
			}),
			surfaceLines(
				projectTarget(),
				"rootEnv",
				[envFileLine("WORKER_SECRET", generateWorkerSecret())],
				{ section: "Worker" },
			),
			surfaceLines(
				projectTarget(),
				"rootEnvExample",
				[envFileLine("WORKER_SECRET", "")],
				{ section: "Worker" },
			),
			leafTextFile(
				ensuredModuleTarget("worker"),
				"env.ts",
				templates.render(workerRecipes["env.ts"], {
					WORKER_SECRET_SCHEMA: serverField(workerSecret),
				}),
			),
			leafTextFile(
				ensuredModuleTarget("worker"),
				"src/app.ts",
				templates.render(workerRecipes["src/app.ts"], {}),
			),
			leafTextFile(
				ensuredModuleTarget("worker"),
				"src/index.ts",
				templates.render(workerRecipes["src/index.ts"], {}),
			),
			leafTextFile(
				ensuredModuleTarget("worker"),
				"src/run.ts",
				templates.render(workerRecipes["src/run.ts"], {}),
			),
			leafTextFile(
				ensuredModuleTarget("worker"),
				"tsdown.config.ts",
				templates.render(workerRecipes["tsdown.config.ts"], { SLUG: slug }),
			),
		];
	},
});

export default catalogued(worker, {
	description:
		"Adds a long-running Hono service with a health route, a bearer-authenticated trigger, and graceful drain.",
	keywords: ["hono", "job", "service", "worker"],
	summary: "Add a background worker service.",
});
