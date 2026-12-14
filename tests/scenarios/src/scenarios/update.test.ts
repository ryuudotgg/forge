import { appendFile, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LockfileSchema } from "@ryuugg/core";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { createAdoptedProject } from "../utils/adopted";
import {
	createProject,
	pathExists,
	readJson,
	readLockfile,
	runCommand,
	tryRunForge,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const mine = "export const mine = 1;\n";

describe("update", () => {
	it("keeps a preexisting sign-in route without installing an unused screen", async () => {
		await withScenarioWorkspace("update-custom-sign-in", async (workspace) => {
			await createProject(workspace, {
				packageManager: "pnpm",
				web: "tanstack-router",
				webName: "app",
				backend: "hono",
				authentication: "better-auth",
				authMethods: ["passkey", "email-otp"],
				emailProvider: "resend",
				orm: "drizzle",
				database: "postgresql",
			});

			const root = workspace.projectRoot;
			const route = "apps/app/src/routes/sign-in.tsx";
			const screen = "apps/app/src/components/auth";
			const generated = await readFile(join(root, route), "utf-8");
			const lock = await readLockfile(root);
			const artifacts = Object.fromEntries(
				Object.entries(lock.artifacts).filter(
					([, file]) =>
						file.path !== route && !file.path.startsWith(`${screen}/`),
				),
			);

			await writeJson(
				join(root, ".forge/lock.json"),
				Schema.encodeSync(LockfileSchema)({ artifacts }),
			);

			await rm(join(root, screen), { recursive: true });
			await writeFile(join(root, route), mine);

			const run = (...args: string[]) =>
				tryRunForge(root, ["update", ...args], {
					workspaceRoot: workspace.workspaceRoot,
				});

			const preview = await run("--dry-run");
			expect(preview.exitCode, preview.stdout + preview.stderr).toBe(0);
			expect(preview.stdout).not.toContain(screen);

			await updateProject(root);
			expect(await readFile(join(root, route), "utf-8")).toBe(mine);
			expect(await pathExists(join(root, screen))).toBe(false);
			expect(
				await pathExists(join(root, ".forge/declined", `${route}.diff`)),
			).toBe(true);

			const updated = await readLockfile(root);
			expect(
				Object.values(updated.artifacts).some((file) =>
					file.path.startsWith(`${screen}/`),
				),
			).toBe(false);

			const check = await run("--check");
			expect(check.exitCode, check.stdout + check.stderr).toBe(0);

			const accepted = await run("--accept-forge");
			expect(accepted.exitCode, accepted.stdout + accepted.stderr).toBe(0);
			expect(await readFile(join(root, route), "utf-8")).toBe(generated);
			expect(await pathExists(join(root, screen, "passkey.tsx"))).toBe(true);
		});
	}, 120_000);

	it("repairs an installed sign-in screen when the route has local edits", async () => {
		await withScenarioWorkspace(
			"update-installed-sign-in",
			async (workspace) => {
				await createProject(workspace, {
					packageManager: "pnpm",
					web: "nextjs",
					authentication: "better-auth",
					authMethods: ["email-password"],
					orm: "drizzle",
					database: "postgresql",
				});

				const root = workspace.projectRoot;
				const route = join(root, "apps/web/app/sign-in/page.tsx");
				const screen = join(root, "apps/web/components/auth/sign-in.tsx");

				const edited = (await readFile(route, "utf-8")) + mine;
				const original = await readFile(screen, "utf-8");
				await writeFile(route, edited);
				await rm(screen);

				await updateProject(root);
				expect(await readFile(route, "utf-8")).toBe(edited);
				expect(await readFile(screen, "utf-8")).toBe(original);
			},
		);
	}, 120_000);

	it("leaves a two-app project clean with keep-user", async () => {
		await withScenarioWorkspace("update-web-apps-clean", async (workspace) => {
			await createProject(workspace, {
				packageManager: "pnpm",
				web: "tanstack-router",
				webApps: [{ name: "site", framework: "nextjs" }],
			});

			const options = { cwd: workspace.projectRoot };
			const init = await runCommand("git", ["init", "-q"], options);
			expect(init.exitCode).toBe(0);
			const add = await runCommand("git", ["add", "."], options);
			expect(add.exitCode).toBe(0);
			const commit = await runCommand(
				"git",
				[
					"-c",
					"user.name=Forge",
					"-c",
					"user.email=forge@example.com",
					"-c",
					"commit.gpgsign=false",
					"-c",
					"core.hooksPath=/dev/null",
					"commit",
					"-qm",
					"fixture",
				],
				options,
			);

			expect(commit.exitCode, commit.stdout + commit.stderr).toBe(0);

			const update = await tryRunForge(
				workspace.projectRoot,
				["update", "--keep-user"],
				{ workspaceRoot: workspace.workspaceRoot },
			);

			expect(update.exitCode, update.stdout + update.stderr).toBe(0);
			const status = await runCommand(
				"git",
				["status", "--porcelain"],
				options,
			);

			expect(status.exitCode).toBe(0);
			expect(status.stdout).toBe("");
		});
	}, 240_000);

	it("leaves a manifest without recorded ports as it is", async () => {
		await withScenarioWorkspace("update-legacy-ports", async (workspace) => {
			await createProject(workspace, {
				packageManager: "pnpm",
				web: "nextjs",
				webApps: [
					{ name: "admin", framework: "nextjs" },
					{ name: "site", framework: "react-router" },
				],
			});

			const manifestPath = join(workspace.projectRoot, ".forge/manifest.json");
			const manifest = await readJson<{
				readonly config: {
					readonly webApps: ReadonlyArray<Record<string, unknown>>;
				};
			}>(manifestPath);

			const legacyConfig = {
				...manifest.config,
				webApps: manifest.config.webApps.map(({ port: _port, ...app }) => app),
			};

			await writeJson(manifestPath, { ...manifest, config: legacyConfig });
			await updateProject(workspace.projectRoot);

			expect(
				(await readJson<{ readonly config: unknown }>(manifestPath)).config,
			).toEqual(legacyConfig);

			const site = await readJson<{ readonly scripts: { dev: string } }>(
				join(workspace.projectRoot, "apps/site/package.json"),
			);

			expect(site.scripts.dev).toContain("--port 3003");
		});
	}, 120_000);

	it("keeps an edited layout durable across updates", async () => {
		await withScenarioWorkspace(
			"update-keep-user-layout",
			async (workspace) => {
				await createProject(workspace, {
					packageManager: "pnpm",
					web: "nextjs",
				});

				const layoutPath = join(
					workspace.projectRoot,
					"apps/web/app/layout.tsx",
				);

				const original = await readFile(layoutPath, "utf-8");
				await appendFile(layoutPath, "// my layout tweak\n", "utf-8");
				const userContent = await readFile(layoutPath, "utf-8");

				const keepUser = await tryRunForge(
					workspace.projectRoot,
					["update", "--keep-user"],
					{ workspaceRoot: workspace.workspaceRoot },
				);

				expect(keepUser.exitCode).toBe(0);
				expect(await readFile(layoutPath, "utf-8")).toBe(userContent);

				const lockfile = await readLockfile(workspace.projectRoot);

				const layoutArtifact = Object.values(lockfile.artifacts).find(
					(artifact) => artifact.path === "apps/web/app/layout.tsx",
				);

				expect(layoutArtifact?.base).toMatchObject({ mergeKind: "text" });

				if (layoutArtifact?.base === undefined)
					throw new Error("Layout Base Not Recorded");

				expect(
					await readFile(
						join(
							workspace.projectRoot,
							".forge/bases",
							layoutArtifact.base.hash,
						),
						"utf-8",
					),
				).toBe(original);

				const before = await stat(layoutPath, { bigint: true });
				const plain = await tryRunForge(workspace.projectRoot, ["update"], {
					workspaceRoot: workspace.workspaceRoot,
				});

				const after = await stat(layoutPath, { bigint: true });

				expect(plain.exitCode).toBe(0);
				expect(await readFile(layoutPath, "utf-8")).toBe(userContent);
				expect(after.ino).toBe(before.ino);
				expect(after.mtimeNs).toBe(before.mtimeNs);
				expect(
					await readFile(
						join(
							workspace.projectRoot,
							".forge/bases",
							layoutArtifact.base.hash,
						),
						"utf-8",
					),
				).toBe(original);
			},
		);
	}, 120_000);

	it("merges an edit to next.config.ts through add and remove", async () => {
		await withScenarioWorkspace("update-code-merge", async (workspace) => {
			await createProject(workspace, { web: "nextjs", style: "tailwind" });

			const configPath = join(workspace.projectRoot, "apps/web/next.config.ts");
			await appendFile(configPath, mine, "utf-8");

			const add = await tryRunForge(workspace.projectRoot, ["add", "drizzle"], {
				workspaceRoot: workspace.workspaceRoot,
			});

			expect(add.exitCode, add.stdout + add.stderr).toBe(0);
			expect(add.stdout).toContain("We merged your edits");
			expect(add.stdout).toContain("apps/web/next.config.ts");

			const added = await readFile(configPath, "utf-8");
			expect(added).toContain(mine);
			expect(added).toContain('transpilePackages: ["@acme/db", "@acme/ui"],');

			const remove = await tryRunForge(
				workspace.projectRoot,
				["remove", "drizzle"],
				{ workspaceRoot: workspace.workspaceRoot },
			);

			expect(remove.exitCode, remove.stdout + remove.stderr).toBe(0);

			const removed = await readFile(configPath, "utf-8");
			expect(removed).toContain(mine);
			expect(removed).toContain('transpilePackages: ["@acme/ui"],');
		});
	}, 240_000);

	const overlapFlags: ReadonlyArray<{ readonly flags: ReadonlyArray<string> }> =
		[{ flags: [] }, { flags: ["--keep-user"] }, { flags: ["--accept-forge"] }];

	it.each(overlapFlags)(
		"settles an edit on Forge's next.config.ts line with $flags",
		async ({ flags }) => {
			await withScenarioWorkspace("update-code-overlap", async (workspace) => {
				await createProject(workspace, { web: "nextjs", style: "tailwind" });

				const configPath = join(
					workspace.projectRoot,
					"apps/web/next.config.ts",
				);

				const original = await readFile(configPath, "utf-8");
				const edited = original.replace('["@acme/ui"]', '["@acme/ui", "mine"]');
				await writeFile(configPath, edited, "utf-8");

				const add = await tryRunForge(
					workspace.projectRoot,
					["add", "drizzle", ...flags],
					{ workspaceRoot: workspace.workspaceRoot },
				);

				const output = add.stdout + add.stderr;
				const content = await readFile(configPath, "utf-8");
				expect(content).not.toContain("<<<<<<<");

				if (flags.length === 0) {
					expect(add.exitCode, output).toBe(2);
					expect(content).toBe(edited);

					expect(output).toContain("apps/web/next.config.ts");
					expect(output).toContain("--keep-user");
					expect(output).toContain("--accept-forge");
					return;
				}

				expect(add.exitCode, output).toBe(0);

				if (flags[0] === "--keep-user") {
					const declined = await readFile(
						join(
							workspace.projectRoot,
							".forge/declined/apps/web/next.config.ts.diff",
						),
						"utf-8",
					);

					expect(content).toBe(edited);
					expect(declined).toContain(
						'+  transpilePackages: ["@acme/db", "@acme/ui"],',
					);

					expect(declined).not.toContain('"mine"');
				} else
					expect(content).toBe(
						original.replace('["@acme/ui"]', '["@acme/db", "@acme/ui"]'),
					);
			});
		},
		240_000,
	);

	it("preserves moved slot paths during replanning", async () => {
		await withScenarioWorkspace("update", async (workspace) => {
			await createProject(workspace, {
				packageManager: "pnpm",
				style: "tailwind",
				web: "nextjs",
			});

			const originalLayoutPath = join(
				workspace.projectRoot,
				"apps/web/app/layout.tsx",
			);

			const movedLayoutPath = join(
				workspace.projectRoot,
				"apps/web/app/(site)/layout.tsx",
			);

			const originalLayout = await readFile(originalLayoutPath, "utf-8");

			const configPath = join(workspace.projectRoot, "apps/web/forge.json");
			const moduleConfig = await readJson<{
				id: string;
				slots: Record<string, string>;
			}>(configPath);

			moduleConfig.slots.layout = "app/(site)/layout.tsx";
			await writeJson(configPath, moduleConfig);

			await updateProject(workspace.projectRoot);

			expect(await pathExists(originalLayoutPath)).toBe(false);
			expect(await readFile(movedLayoutPath, "utf-8")).toBe(originalLayout);

			const updatedConfig = await readJson<{
				slots: Record<string, string>;
			}>(configPath);

			expect(updatedConfig.slots.layout).toBe("app/(site)/layout.tsx");
		});
	}, 120_000);

	it("restores missing managed files from the lockfile", async () => {
		await withScenarioWorkspace("update-heal", async (workspace) => {
			await createProject(workspace, {
				packageManager: "pnpm",
				style: "tailwind",
				web: "nextjs",
			});

			const layoutPath = join(workspace.projectRoot, "apps/web/app/layout.tsx");
			const originalLayout = await readFile(layoutPath, "utf-8");

			await rm(layoutPath, { force: true });
			expect(await pathExists(layoutPath)).toBe(false);

			await updateProject(workspace.projectRoot);

			expect(await readFile(layoutPath, "utf-8")).toBe(originalLayout);
		});
	}, 120_000);

	it("keeps a deleted Hono server absent", async () => {
		await withScenarioWorkspace("update-deleted-server", async (workspace) => {
			await createProject(workspace, {
				backend: "hono",
				packageManager: "pnpm",
				web: "nextjs",
			});

			const serverRoot = join(workspace.projectRoot, "apps/server");
			expect(await pathExists(join(serverRoot, "forge.json"))).toBe(true);

			await rm(serverRoot, { force: true, recursive: true });
			await updateProject(workspace.projectRoot);
			await updateProject(workspace.projectRoot);

			expect(await pathExists(serverRoot)).toBe(false);

			const manifest = await readJson<{
				modules: Record<string, { readonly root?: string }>;
			}>(join(workspace.projectRoot, ".forge/manifest.json"));

			expect(
				Object.values(manifest.modules).map((module) => module.root),
			).not.toContain("apps/server");
		});
	}, 120_000);

	it("keeps a deleted secondary web app absent and points at forge remove", async () => {
		await withScenarioWorkspace(
			"update-deleted-secondary",
			async (workspace) => {
				await createProject(workspace, {
					packageManager: "pnpm",
					web: "nextjs",
					webApps: [{ name: "admin", framework: "nextjs" }],
				});

				const adminRoot = join(workspace.projectRoot, "apps/admin");
				await rm(adminRoot, { force: true, recursive: true });

				const update = await tryRunForge(workspace.projectRoot, ["update"], {
					workspaceRoot: workspace.workspaceRoot,
				});

				expect(update.exitCode, update.stdout + update.stderr).toBe(0);
				expect(update.stdout).toContain(
					"We skipped the admin web app because its folder is missing. Run forge remove admin to drop it from your config.",
				);

				expect(await pathExists(adminRoot)).toBe(false);

				const remove = await tryRunForge(
					workspace.projectRoot,
					["remove", "admin"],
					{ workspaceRoot: workspace.workspaceRoot },
				);

				expect(remove.exitCode, remove.stdout + remove.stderr).toBe(0);
				expect(await pathExists(adminRoot)).toBe(false);
				expect(
					(
						await readJson<{
							readonly config: { readonly webApps?: ReadonlyArray<unknown> };
						}>(join(workspace.projectRoot, ".forge/manifest.json"))
					).config.webApps ?? [],
				).toEqual([]);
			},
		);
	}, 120_000);

	it("surfaces planner failures as a friendly error with exit 1", async () => {
		await withScenarioWorkspace("update-planner-error", async (workspace) => {
			await createProject(workspace, {
				packageManager: "pnpm",
				web: "nextjs",
			});

			const manifestPath = join(workspace.projectRoot, ".forge/manifest.json");
			const manifest = await readJson<{
				config: Record<string, unknown>;
				installs: Array<{
					definitionId: string;
					targets: Array<Record<string, string>>;
				}>;
			}>(manifestPath);

			manifest.installs.push({
				definitionId: "nativewind",
				targets: [{ kind: "project" }],
			});

			await writeJson(manifestPath, manifest);

			const result = await tryRunForge(workspace.projectRoot, ["update"], {
				workspaceRoot: workspace.workspaceRoot,
			});

			expect(result.exitCode).toBe(1);
			expect(result.stdout + result.stderr).toContain(
				"We couldn't plan this change. This project's choices leave out expo/base, which nativewind needs.",
			);

			expect(result.stdout + result.stderr).not.toContain("FiberFailure");
		});
	}, 240_000);

	it("keeps a project adopted by a pre-release build working", async () => {
		await withScenarioWorkspace("update-adopted", async (workspace) => {
			await createAdoptedProject(workspace);

			const manifestPath = join(workspace.projectRoot, ".forge/manifest.json");
			expect(await readFile(manifestPath, "utf-8")).toContain('"versions"');

			const run = async (args: string[]) => {
				const result = await tryRunForge(workspace.projectRoot, args, {
					workspaceRoot: workspace.workspaceRoot,
				});

				expect(result.exitCode, result.stdout + result.stderr).toBe(0);
				return await readFile(manifestPath, "utf-8");
			};

			expect(await run(["update", "--keep-user"])).not.toContain('"versions"');

			expect(await run(["add", "vitest", "--no-install"])).toContain(
				'"definitionId": "vitest"',
			);
		});
	}, 240_000);
});
