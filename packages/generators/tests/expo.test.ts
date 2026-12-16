import { ForgeError } from "@ryuugg/core";
import { describe, expect, it } from "vitest";
import { expoFramework, type ForgeConfig } from "../src";
import { apiRecipes } from "../src/api/templates";
import { authRecipes } from "../src/auth/templates";
import { expoScheme } from "../src/frameworks/expo";
import { frameworkRecipes } from "../src/frameworks/templates";
import { styleRecipes } from "../src/style/templates";
import { templates } from "../src/template";
import { plannedProject } from "./planner-harness";

function mobileConfig(overrides: ForgeConfig = {}): ForgeConfig {
	return {
		backend: "hono",
		catalogs: "scoped",
		mobile: "expo",
		name: "Acme",
		packageManager: "pnpm",
		platforms: ["web", "mobile"],
		runtime: "Node.js",
		slug: "acme",
		web: "nextjs",
		...overrides,
	};
}

function writeContent(
	plan: Awaited<ReturnType<typeof plannedProject>>,
	path: string,
) {
	const write = plan.writes.find((entry) => entry.path === path);
	if (write === undefined) throw new Error(`Missing Write: ${path}`);
	return write.content;
}

function expectedTrpcClient(usesAuth: boolean) {
	return templates.render(apiRecipes["trpc/expo/client.ts"], {
		AUTH_HEADERS: usesAuth
			? "      async headers() {\n        const cookies = await authClient.getCookie();\n        return cookies ? { Cookie: cookies } : {};\n      },\n"
			: "",
		AUTH_IMPORT: usesAuth
			? 'import { authClient } from "./auth-client";\n'
			: "",
		SLUG: "acme",
	});
}

function expectedOrpcClient(usesAuth: boolean) {
	return templates.render(apiRecipes["orpc/expo/client.ts"], {
		AUTH_HEADERS: usesAuth
			? "  async headers() {\n    const cookies = await authClient.getCookie();\n    return cookies ? { Cookie: cookies } : {};\n  },\n"
			: "",
		AUTH_IMPORT: usesAuth
			? 'import { authClient } from "./auth-client";\n'
			: "",
		SLUG: "acme",
	});
}

const authOverrides: ForgeConfig = {
	authentication: "better-auth",
	database: "sqlite",
	orm: "drizzle",
};

const trpcOverrides: ForgeConfig = { rpc: "trpc" };

describe("Expo mobile framework", () => {
	it.each([
		["123-acme", "app-123-acme"],
		["Acme_App", "acmeapp"],
	] as const)("derives the Expo scheme for %s", (slug, scheme) => {
		expect(expoScheme(slug)).toBe(scheme);
	});

	it("declares the Expo framework contract", () => {
		expect(expoFramework).toMatchObject({
			buildOutputs: [],
			clientEnvPrefix: "EXPO_PUBLIC_",
			configFile: "app.json",
			ignoreDirs: [".expo/"],
			slots: ["layout", "page"],
			sourceRoot: "src",
			tsconfigPreset: { name: "expo" },
		});

		expect(expoFramework.tsconfigPreset.content).not.toHaveProperty("extends");
	});

	it("renders the Expo app metadata, environment, and layout", async () => {
		const plan = await plannedProject(mobileConfig());
		const packageJson: unknown = JSON.parse(
			writeContent(plan, "apps/mobile/package.json"),
		);

		const tsconfig: unknown = JSON.parse(
			writeContent(plan, "apps/mobile/tsconfig.json"),
		);

		expect(writeContent(plan, "apps/mobile/app.json")).toBe(
			templates.render(frameworkRecipes["expo/app.json"], {
				SCHEME: "acme",
				SLUG: "acme",
			}),
		);

		expect(packageJson).toMatchObject({
			main: "expo-router/entry",
			name: "@acme/mobile",
			scripts: {
				android: "pnpm with-env expo run:android",
				dev: "pnpm with-env expo start",
				ios: "pnpm with-env expo run:ios",
				typecheck: "tsc --noEmit",
				"with-env": "dotenv -e ../../.env --",
			},
		});

		expect(packageJson).not.toHaveProperty("scripts.build");
		expect(tsconfig).toHaveProperty("extends", [
			"expo/tsconfig.base",
			"@acme/tsconfig/expo.json",
		]);

		expect(writeContent(plan, "apps/mobile/env.ts")).toBe(
			templates.render(frameworkRecipes["expo/env.ts"], {
				SERVER_ORIGIN: "http://localhost:3001",
			}),
		);

		expect(writeContent(plan, "apps/mobile/src/app/_layout.tsx")).toBe(
			templates.render(frameworkRecipes["expo/src/app/_layout.tsx"], {
				GLOBAL_CSS_IMPORT: "",
			}),
		);
	});

	it.each([false, true])(
		"renders NativeWind selection=%s",
		async (selected) => {
			const plan = await plannedProject(
				mobileConfig({
					nativeStyleFramework: selected ? "nativewind" : undefined,
				}),
			);

			for (const file of [
				"global.css",
				"metro.config.js",
				"postcss.config.mjs",
				"nativewind-env.d.ts",
			] as const) {
				const path = `apps/mobile/${file}`;
				if (selected)
					expect(writeContent(plan, path)).toBe(
						templates.render(styleRecipes[`nativewind/${file}`], {}),
					);
				else
					expect(plan.writes.some((write) => write.path === path)).toBe(false);
			}

			expect(writeContent(plan, "apps/mobile/src/app/_layout.tsx")).toBe(
				selected
					? 'import { Stack } from "expo-router";\n\nimport "../../global.css";\n\nexport default function RootLayout() {\n  return <Stack />;\n}\n'
					: 'import { Stack } from "expo-router";\n\nexport default function RootLayout() {\n  return <Stack />;\n}\n',
			);

			expect(writeContent(plan, "apps/mobile/src/app/index.tsx")).toBe(
				templates.render(
					frameworkRecipes[
						selected
							? "expo/src/app/index.nativewind.tsx"
							: "expo/src/app/index.tsx"
					],
					{},
				),
			);

			const packageJson: unknown = JSON.parse(
				writeContent(plan, "apps/mobile/package.json"),
			);

			if (selected) {
				const tsconfig: unknown = JSON.parse(
					writeContent(plan, "apps/mobile/tsconfig.json"),
				);

				expect(packageJson).toMatchObject({
					dependencies: {
						nativewind: expect.any(String),
						"react-native-css": expect.any(String),
						"react-native-reanimated": expect.any(String),
						"react-native-worklets": expect.any(String),
					},
					devDependencies: {
						"@react-native/metro-config": "catalog:tooling",
						tailwindcss: expect.any(String),
						"@tailwindcss/postcss": expect.any(String),
					},
				});

				expect(tsconfig).toHaveProperty("include", [
					"**/*.ts",
					"**/*.tsx",
					".expo/types/**/*.ts",
					"expo-env.d.ts",
					"nativewind-env.d.ts",
				]);

				const workspace = writeContent(plan, "pnpm-workspace.yaml");
				expect(workspace.split("\noverrides:\n")[1]).toContain(
					"  lightningcss: 1.30.1\n",
				);
			} else
				expect(packageJson).not.toHaveProperty([
					"devDependencies",
					"@react-native/metro-config",
				]);

			for (const write of plan.writes.filter((entry) =>
				entry.path.startsWith("apps/mobile/"),
			))
				expect(write.content, write.path).not.toContain("\t");
		},
	);

	it("uses the self-hosted web origin for the Expo environment", async () => {
		const plan = await plannedProject(
			mobileConfig({ backend: "self", web: "nextjs" }),
		);

		expect(writeContent(plan, "apps/mobile/env.ts")).toContain(
			'z.url().default("http://localhost:3000")',
		);
	});

	it("plans the mobile module, preset, and slot map", async () => {
		const plan = await plannedProject(mobileConfig());
		const mobile = Object.values(plan.manifest.modules).find(
			(module) => module.root === "apps/mobile",
		);

		expect(mobile).toMatchObject({ root: "apps/mobile" });

		const marker = writeContent(plan, "apps/mobile/forge.json");
		expect(marker).toContain('"framework": "expo"');
		expect(marker).toContain('"id": "expo/base"');
		expect(marker).toContain('"layout": "src/app/_layout.tsx"');
		expect(marker).toContain('"page": "src/app/index.tsx"');
		expect(plan.writes.map((write) => write.path)).toEqual(
			expect.arrayContaining([
				"apps/mobile/forge.json",
				"apps/mobile/app.json",
				"apps/mobile/package.json",
				"apps/mobile/tsconfig.json",
				"apps/mobile/env.ts",
				"apps/mobile/src/app/_layout.tsx",
				"apps/mobile/src/app/index.tsx",
				"tooling/tsconfig/expo.json",
			]),
		);

		expect(writeContent(plan, "tooling/tsconfig/expo.json")).not.toContain(
			'"extends"',
		);
	});

	it.each([
		[false, false],
		[true, false],
		[false, true],
		[true, true],
	] as const)(
		"renders mobile clients for trpc=%s auth=%s",
		async (usesTrpc, usesAuth) => {
			const plan = await plannedProject(
				mobileConfig({
					...(usesAuth ? authOverrides : {}),
					...(usesTrpc ? trpcOverrides : {}),
				}),
			);

			const paths = plan.writes.map((write) => write.path);

			expect(paths.includes("apps/mobile/src/lib/trpc.ts")).toBe(usesTrpc);
			expect(paths.includes("apps/mobile/src/lib/auth-client.ts")).toBe(
				usesAuth,
			);

			if (usesTrpc)
				expect(writeContent(plan, "apps/mobile/src/lib/trpc.ts")).toBe(
					expectedTrpcClient(usesAuth),
				);

			if (usesTrpc && usesAuth)
				expect(writeContent(plan, "apps/mobile/src/lib/trpc.ts")).toContain(
					'import { env } from "../../env";\nimport { authClient } from "./auth-client";\n',
				);

			if (usesAuth)
				expect(writeContent(plan, "apps/mobile/src/lib/auth-client.ts")).toBe(
					templates.render(authRecipes["better-auth/expo/auth-client.ts"], {
						CLIENT_PLUGINS: "",
						CLIENT_PLUGIN_IMPORTS: "",
						SCHEME: "acme",
						SLUG: "acme",
					}),
				);

			expect(
				plan.writes
					.filter(
						(entry) =>
							entry.path.startsWith("apps/mobile/") &&
							entry.content.includes("\t"),
					)
					.map((entry) => entry.path),
			).toEqual([]);
		},
	);

	it.each([
		{ backend: "self", web: "nextjs" },
		{ backend: "self", web: "react-router" },
		{ backend: "self", web: "tanstack-start" },
		{ backend: "hono", web: "nextjs" },
		{ backend: "express", web: "nextjs" },
		{ backend: "fastify", web: "nextjs" },
		{ backend: "hono", web: undefined, platforms: ["mobile"] },
	] satisfies ReadonlyArray<ForgeConfig>)(
		"renders the oRPC Expo client on $backend with $web",
		async (host) => {
			for (const usesAuth of [false, true]) {
				const plan = await plannedProject(
					mobileConfig({
						...host,
						...(usesAuth ? authOverrides : {}),
						rpc: "orpc",
					}),
				);

				const content = writeContent(plan, "apps/mobile/src/lib/orpc.ts");
				const packageJson: unknown = JSON.parse(
					writeContent(plan, "apps/mobile/package.json"),
				);

				expect(content).toBe(expectedOrpcClient(usesAuth));

				if (usesAuth)
					expect(content).toContain(
						'import { env } from "../../env";\nimport { authClient } from "./auth-client";\n',
					);

				expect(content).not.toContain("\t");
				expect(
					plan.writes.some(
						(write) => write.path === "apps/mobile/src/lib/trpc.ts",
					),
				).toBe(false);

				expect(packageJson).toMatchObject({
					dependencies: {
						"@acme/orpc": "workspace:*",
						"@orpc/client": expect.any(String),
						"@orpc/server": expect.any(String),
					},
				});

				expect(packageJson).not.toHaveProperty([
					"dependencies",
					"@orpc/tanstack-query",
				]);

				expect(writeContent(plan, "apps/mobile/package.json")).not.toContain(
					'"@trpc/',
				);
			}
		},
	);

	it("renders self-hosted tRPC and auth mobile clients with dependencies", async () => {
		const plan = await plannedProject(
			mobileConfig({
				...authOverrides,
				...trpcOverrides,
				backend: "self",
				web: "nextjs",
			}),
		);

		const paths = plan.writes.map((write) => write.path);
		const packageJson: unknown = JSON.parse(
			writeContent(plan, "apps/mobile/package.json"),
		);

		expect(
			paths
				.filter(
					(path) =>
						path === "apps/mobile/src/lib/auth-client.ts" ||
						path === "apps/mobile/src/lib/trpc.ts",
				)
				.toSorted(),
		).toEqual([
			"apps/mobile/src/lib/auth-client.ts",
			"apps/mobile/src/lib/trpc.ts",
		]);

		expect(packageJson).toMatchObject({
			dependencies: {
				"@acme/trpc": "workspace:*",
				"@better-auth/expo": expect.any(String),
				"@tanstack/react-query": expect.any(String),
				"@trpc/client": expect.any(String),
				"@trpc/server": expect.any(String),
				"better-auth": expect.any(String),
				"expo-secure-store": expect.any(String),
				superjson: expect.any(String),
			},
		});
	});

	it("uses a valid Expo scheme for digit-leading slugs", async () => {
		const plan = await plannedProject(
			mobileConfig({
				...authOverrides,
				slug: "123-acme",
			}),
		);

		expect(writeContent(plan, "apps/mobile/app.json")).toContain(
			'"scheme": "app-123-acme"',
		);

		expect(writeContent(plan, "packages/auth/src/index.ts")).toContain(
			'"app-123-acme://"',
		);

		expect(writeContent(plan, "apps/mobile/src/lib/auth-client.ts")).toContain(
			'scheme: "app-123-acme"',
		);
	});

	it("plans a mobile-only app without API consumers", async () => {
		const plan = await plannedProject(
			mobileConfig({
				backend: undefined,
				platforms: ["mobile"],
				web: undefined,
			}),
		);

		expect(
			Object.values(plan.manifest.modules).some(
				(module) => module.root === "apps/mobile",
			),
		).toBe(true);

		expect(
			plan.writes.some((write) => write.path.startsWith("apps/web/")),
		).toBe(false);

		expect(
			plan.writes.some((write) => write.path.startsWith("apps/server/")),
		).toBe(false);
	});

	it.each([
		{ rpc: "trpc", name: "tRPC" },
		{ rpc: "orpc", name: "oRPC" },
	] satisfies ReadonlyArray<{ rpc: ForgeConfig["rpc"]; name: string }>)(
		"rejects a mobile-only $name project without an API host",
		async ({ rpc, name }) => {
			const error = await plannedProject(
				mobileConfig({
					backend: undefined,
					platforms: ["mobile"],
					rpc,
					web: undefined,
				}),
			).catch((cause: unknown) => cause);

			expect(error).toBeInstanceOf(ForgeError);
			expect(error).toHaveProperty(
				"message",
				`${name} does not support Expo yet.`,
			);
		},
	);

	it("adds the Expo environment and gitignore entries once", async () => {
		const plan = await plannedProject(mobileConfig());

		expect(writeContent(plan, ".env")).toContain(
			'# Expo\nEXPO_PUBLIC_SERVER_URL="http://localhost:3001"',
		);

		expect(
			writeContent(plan, ".gitignore")
				.split("\n")
				.filter((line) => line === ".expo/"),
		).toHaveLength(1);
	});

	it("renders the mobile Better Auth server markers", async () => {
		const expoOnly = await plannedProject(
			mobileConfig({
				authentication: "better-auth",
				backend: "self",
				database: "sqlite",
				orm: "drizzle",
				web: "react-router",
			}),
		);

		const expoAndNext = await plannedProject(
			mobileConfig({
				authentication: "better-auth",
				backend: "self",
				database: "sqlite",
				orm: "drizzle",
				web: "nextjs",
			}),
		);

		const standalone = await plannedProject(
			mobileConfig({
				authentication: "better-auth",
				database: "sqlite",
				orm: "drizzle",
			}),
		);

		const expoOnlyIndex = writeContent(expoOnly, "packages/auth/src/index.ts");
		expect(expoOnlyIndex).toContain(
			'import { expo } from "@better-auth/expo";',
		);

		expect(expoOnlyIndex).toContain("plugins: [expo()]");
		expect(expoOnlyIndex).toContain('trustedOrigins: ["acme://"]');
		expect(expoOnlyIndex).toContain("emailAndPassword: { enabled: true }");
		expect(writeContent(expoOnly, "packages/db/src/schema/auth.ts")).toContain(
			"password: text()",
		);

		const expoAndNextIndex = writeContent(
			expoAndNext,
			"packages/auth/src/index.ts",
		);

		expect(expoAndNextIndex).toContain("plugins: [expo(), nextCookies()]");
		expect(
			writeContent(expoAndNext, "packages/db/src/schema/auth.ts"),
		).toContain("password: text()");

		const standaloneIndex = writeContent(
			standalone,
			"packages/auth/src/index.ts",
		);

		expect(standaloneIndex).toContain(
			'trustedOrigins: [env.WEB_URL, "acme://"]',
		);

		expect(writeContent(standalone, "packages/auth/package.json")).toContain(
			'"@better-auth/expo"',
		);
	});
});
