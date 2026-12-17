import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizedProject } from "../byte-identity";
import {
	addAddon,
	createProject,
	pathExists,
	projectTree,
	readManifest,
	removeAddon,
	runForge,
	seedProject,
	tryRunForge,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const app = {
	web: "nextjs",
	backend: "self",
	database: "none",
	orm: "none",
	rpc: "none",
};

describe("WorkOS AuthKit", () => {
	it("creates the same hosted sign-in from flags and config", async () => {
		await withScenarioWorkspace(
			"workos-create",
			async ({ workspaceRoot, projectRoot }) => {
				const name = "workos-demo";
				const settings = join(workspaceRoot, "settings.json");
				await writeJson(settings, { name, ...app, authentication: "workos" });
				await runForge(projectRoot, [
					"create",
					"--config",
					settings,
					"--no-install",
					"--no-git",
				]);

				await runForge(workspaceRoot, [
					"create",
					"--name",
					name,
					"--web",
					"nextjs",
					"--backend",
					"self",
					"--auth",
					"workos",
					"--database",
					"none",
					"--orm",
					"none",
					"--rpc",
					"none",
					"--yes",
					"--no-install",
					"--no-git",
				]);

				const files = await normalizedProject(join(workspaceRoot, name));
				const fromConfig = await normalizedProject(join(projectRoot, name));
				expect([...files.keys()].sort()).toEqual([...fromConfig.keys()].sort());

				for (const [path, bytes] of files) {
					const other = fromConfig.get(path)?.toString("utf8") ?? "";
					if (path.endsWith(".json"))
						expect(JSON.parse(other), path).toEqual(
							JSON.parse(bytes.toString("utf8")),
						);
					else expect(other, path).toBe(bytes.toString("utf8"));
				}

				const text = (path: string) => files.get(path)?.toString("utf8");
				expect(
					[...files.keys()].filter((path) => path.endsWith("/proxy.ts")),
				).toEqual(["apps/web/proxy.ts"]);

				expect(text("apps/web/proxy.ts")).toContain("authkitProxy()");
				expect(text("apps/web/app/page.tsx")).toContain('href="/sign-in"');
				expect(text("apps/web/app/sign-in/route.ts")).toContain("getSignInUrl");
				expect(text("apps/web/app/callback/route.ts")).toContain(
					"GET = handleAuth",
				);

				expect(text("apps/web/next.config.ts")).toContain(
					"ignore: [/^\\/callback/]",
				);

				expect(text("apps/web/app/callback/route.ts")).toContain(
					"baseURL: new URL(env.NEXT_PUBLIC_WORKOS_REDIRECT_URI).origin",
				);

				expect(text("apps/web/app/account/page.tsx")).toContain(
					"ensureSignedIn: true",
				);

				expect(text("apps/web/app/account/page.tsx")).toContain("signOut()");
				expect(text("apps/web/package.json")).toContain(
					"@workos-inc/authkit-nextjs",
				);

				expect(text("apps/web/package.json")).toContain("@workos-inc/node");
				expect(text("README.md")).toContain("http://localhost:3000/callback");
				expect(text("README.md")).toContain("sign-out URI");
				expect(
					[...files.keys()].some((path) => /^packages\/(auth|db)\//.test(path)),
				).toBe(false);

				expect([...files.values()].join("\n")).not.toMatch(
					/better-auth|WORKOS_API_KEY|DATABASE_URL/,
				);
			},
		);
	});

	it("documents missing local settings without changing an existing .env", async () => {
		await withScenarioWorkspace("workos-local-env", async (workspace) => {
			await createProject(workspace, app);
			const root = workspace.projectRoot;
			const env = join(root, ".env");
			const local = "LOCAL_SETTING=keep\n";
			await writeFile(env, local);
			await addAddon(root, "workos");

			expect(await readFile(env, "utf8")).toBe(local);
			const readme = await readFile(join(root, "README.md"), "utf8");
			expect(readme).toContain(
				"NEXT_PUBLIC_WORKOS_REDIRECT_URI=http://localhost:3000/callback",
			);

			expect(readme).toMatch(
				/WORKOS_COOKIE_PASSWORD[^\n]+openssl rand -hex 32/,
			);
			expect(readme).not.toContain("Forge already wrote");
		});
	});

	it("preserves edits and credentials through add, repeated updates and removal", async () => {
		await withScenarioWorkspace("workos-lifecycle", async (workspace) => {
			await seedProject(workspace, { ...app, webName: "store" });
			const root = workspace.projectRoot;
			const proxy = join(root, "apps/store/proxy.ts");
			await writeFile(proxy, "export default function proxy() {}\n");
			const before = await projectTree(root);
			const refused = await tryRunForge(root, [
				"add",
				"workos",
				"--accept-forge",
			]);

			expect(refused.exitCode).not.toBe(0);
			expect(refused.stdout + refused.stderr).toContain("proxy.ts");
			expect(await projectTree(root)).toEqual(before);

			await rm(proxy);
			await addAddon(root, "workos");
			expect(await pathExists(proxy)).toBe(true);
			expect((await readManifest(root)).config.authentication).toBe("workos");

			const env = join(root, ".env");
			const password = /WORKOS_COOKIE_PASSWORD="([a-f0-9]{64})"/.exec(
				await readFile(env, "utf8"),
			)?.[1];

			if (!password) throw new Error("Missing Local Cookie Password");

			expect(await readFile(join(root, ".env.example"), "utf8")).toContain(
				'WORKOS_COOKIE_PASSWORD=""',
			);

			for (const [path, kind] of Object.entries(await projectTree(root))) {
				if (kind === "directory" || path === ".env") continue;
				const content = await readFile(join(root, path), "utf8");
				expect(content.includes(password), path).toBe(false);
			}

			const local = `WORKOS_CLIENT_ID="client_mine"\nWORKOS_COOKIE_PASSWORD="${crypto.randomUUID()}"\n`;
			await writeFile(env, local);
			const home = join(root, "apps/store/app/page.tsx");
			const edited =
				"export default function Home() { return <main>My store</main> }\n";

			await writeFile(home, edited);
			await updateProject(root);
			const updated = await projectTree(root);
			await updateProject(root);
			expect(await projectTree(root)).toEqual(updated);

			for (const id of ["better-auth", "trpc", "clerk", "worker"]) {
				await expect(addAddon(root, id)).rejects.toThrow();
				expect(await projectTree(root)).toEqual(updated);
			}

			await removeAddon(root, "workos");
			expect((await readManifest(root)).config.authentication).toBeUndefined();
			expect(await pathExists(proxy)).toBe(false);
			expect(await readFile(home, "utf8")).toBe(edited);
			expect(await readFile(env, "utf8")).toBe(local);
			expect(
				await readFile(join(root, "apps/store/package.json"), "utf8"),
			).not.toContain("@workos-inc");
		});
	});

	it.each([
		{ authMethods: ["email-password"] },
		{ authPlugins: ["admin"] },
		{ authenticationCustomUI: false },
		{ webApps: [{ framework: "nextjs", name: "admin" }] },
		{ backend: "hono" },
		{ addons: ["worker"] },
		{ web: "tanstack-start" },
		{ platforms: ["web", "mobile"], mobile: "expo" },
		{ database: "sqlite" },
		{ database: "sqlite", orm: "drizzle" },
		{ rpc: "orpc" },
	])("rejects %j before writing", async (selection) => {
		await withScenarioWorkspace(
			"workos-refused",
			async ({ workspaceRoot, projectRoot }) => {
				const path = join(workspaceRoot, "settings.json");
				await writeJson(path, {
					name: "project",
					...app,
					authentication: "workos",
					...selection,
				});

				const result = await tryRunForge(workspaceRoot, [
					"create",
					"--config",
					path,
					"--no-install",
					"--no-git",
				]);

				expect(result.exitCode).not.toBe(0);
				expect(result.stdout + result.stderr).toContain("WorkOS");
				expect(await projectTree(projectRoot)).toEqual({});
			},
		);
	});
});
