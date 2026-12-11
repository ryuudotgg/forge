import {
	defineAddon,
	ensuredModuleTarget,
	ensurePackageModule,
	leafTextFile,
	surfaceDependencies,
	surfaceJson,
} from "@ryuugg/core";
import { Effect } from "effect";
import { isApiHostModule, rpcProviderError } from "../../api-host";
import { deps } from "../../deps";
import { catalogued } from "../../registry/types";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { typesNodeRef } from "../../versions";
import { type OrpcPackageModule, renderOrpcTemplate } from "./shared";

const orpcPackageModules: ReadonlyArray<OrpcPackageModule> = [
	"index",
	"orpc",
	"router",
];

const orpc = defineAddon<ResolvedForgeConfig, "orpc">({
	id: "orpc",
	name: "oRPC",
	version: "0.1.0",
	category: "addon",
	exclusive: false,
	dependencies: [{ id: "typescript", type: "addon" }],
	targetMode: "single",
	target: isApiHostModule,
	when: (config) => config.rpc === "orpc",
	contribute: ({ commandVersions, config, frameworks }) => {
		const failure = rpcProviderError(config, "orpc", frameworks);
		if (failure !== undefined) return Effect.fail(failure);

		const slug = config.slug;
		const moduleDeps: Array<{
			name: string;
			version: string;
			type: "dependencies";
		}> = [];

		if (config.orm !== undefined)
			moduleDeps.push({
				name: `@${slug}/db`,
				version: "workspace:*",
				type: "dependencies",
			});

		if (config.authentication === "better-auth")
			moduleDeps.push({
				name: `@${slug}/auth`,
				version: "workspace:*",
				type: "dependencies",
			});

		const target = ensuredModuleTarget("orpc");
		return [
			ensurePackageModule("orpc", "packages/orpc", {
				packageType: "library",
				template: { id: "orpc", version: 1 },
				capabilities: ["orpc"],
				slots: {},
			}),
			surfaceJson(target, "packageJson", {
				name: `@${slug}/orpc`,
				private: true,
				type: "module",
				exports: { ".": "./src/index.ts" },
				scripts: { typecheck: "tsc --noEmit" },
			}),
			surfaceJson(target, "tsconfig", {
				extends: `@${slug}/tsconfig/base.json`,
				compilerOptions: {
					types: ["node"],
					paths: { [`@${slug}/orpc/*`]: ["./src/*"] },
				},
				include: ["./src"],
				exclude: ["node_modules"],
			}),
			surfaceDependencies(target, "packageJson", [
				...moduleDeps,
				{ ...deps.orpcServer, type: "dependencies" },
				{
					name: `@${slug}/tsconfig`,
					version: "workspace:*",
					type: "devDependencies",
				},
				{ ...typesNodeRef(commandVersions), type: "devDependencies" },
				{ ...deps.typescript, type: "devDependencies" },
			]),
			...orpcPackageModules.map((name) =>
				leafTextFile(
					target,
					`src/${name}.ts`,
					renderOrpcTemplate(config, `packages/orpc/src/${name}.ts`),
				),
			),
		];
	},
});

export default catalogued(orpc, {
	description:
		"Adds oRPC server and client files to compatible Forge application targets.",
	keywords: ["api", "rpc", "orpc", "typescript"],
	summary: "Add oRPC to an app target.",
});
