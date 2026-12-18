import {
	appendFile,
	cp,
	mkdir,
	readdir,
	readFile,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type { InspectedFile, Manifest } from "@ryuugg/core";
import { describe, expect, it } from "vitest";
import { emailBaselineConfig } from "../smoke-configs";
import {
	commitFixture,
	expectRun,
	pathExists,
	projectTree,
	readJson,
	readLockfile,
	type ScenarioProject,
	seedProject,
	tryRunForge,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";
import { plantBase, plantVersion } from "../utils/versions";

const acme = {
	platforms: ["web"],
	web: "nextjs",
	style: "tailwind",
	addons: ["vitest"],
};

const withEnv = {
	...acme,
	packageManager: "pnpm",
	orm: "drizzle",
	addons: ["vitest", "github-ci"],
};

async function forgeWithoutWrites(
	workspace: ScenarioProject,
	args: ReadonlyArray<string>,
) {
	const before = await projectTree(workspace.projectRoot);
	const result = await tryRunForge(workspace.projectRoot, args, {
		workspaceRoot: workspace.workspaceRoot,
	});

	expect(await projectTree(workspace.projectRoot)).toEqual(before);
	return { ...result, output: result.stdout + result.stderr };
}

async function editTranspilePackages(projectRoot: string) {
	const path = join(projectRoot, "apps/web/next.config.ts");
	const source = await readFile(path, "utf-8");
	const edited = source.replace(
		'transpilePackages: ["@acme/ui"]',
		'transpilePackages: ["@acme/ui", "@acme/extra"]',
	);

	expect(edited).not.toBe(source);
	await writeFile(path, edited);
}

async function pinDatabaseDependency(projectRoot: string) {
	const path = join(projectRoot, "apps/web/package.json");
	const manifest = await readJson<{ dependencies: Record<string, string> }>(
		path,
	);

	manifest.dependencies["@acme/db"] = "1.0.0";
	await writeJson(path, manifest);
}

describe("preview and exit status", () => {
	it("keeps unrelated updates pending across scoped previews and conflict policies", async () => {
		await withScenarioWorkspace("only", async (workspace) => {
			const { projectRoot: root, workspaceRoot } = workspace;
			await seedProject(workspace, {
				...acme,
				packageManager: "pnpm",
				addons: ["vscode", "github-ci"],
			});

			const editor = ".vscode/settings.json";
			const ci = ".github/workflows/ci.yml";
			for (const path of [editor, ci]) {
				const stale = await plantBase(
					workspace,
					path,
					(content) => `obsolete\n${content}`,
				);

				await writeFile(join(root, path), stale);
			}

			const control = join(workspaceRoot, "control");
			await cp(root, control, { recursive: true });

			const only = ["update", "--only", "vscode"];
			const both = [...only, "--only", "github-ci"];

			for (const args of [
				["update", "--only", "unknown"],
				[...only, "--only", "lefthook"],
			]) {
				const invalid = await forgeWithoutWrites(workspace, [
					...args,
					"--json",
				]);

				expect(invalid.exitCode, invalid.output).toBe(1);
				expect(JSON.parse(invalid.stdout)).toMatchObject({ status: "error" });
			}

			for (const flag of ["--check", "--dry-run", "--diff"]) {
				const preview = await forgeWithoutWrites(workspace, [
					...only,
					flag,
					"--json",
				]);

				expect(preview.exitCode, preview.output).toBe(
					flag === "--check" ? 2 : 0,
				);

				expect(JSON.parse(preview.stdout)).toMatchObject({
					written: [editor],
					next: "forge update --only vscode",
				});

				expect(preview.output).not.toContain(ci);
			}

			const run = async (project: string, args: string[]) => {
				const result = await tryRunForge(project, [...args, "--json"], {
					workspaceRoot,
				});

				expect(result.exitCode, result.stdout + result.stderr).toBe(0);
				return JSON.parse(result.stdout);
			};

			await run(control, ["update"]);
			const copy = join(workspaceRoot, "both");
			await cp(root, copy, { recursive: true });
			await run(copy, both);
			expect(await projectTree(copy)).toEqual(await projectTree(control));

			const lock = await readLockfile(root);
			const id = `project:file:${ci}`;
			const record = lock.artifacts[id];
			if (!record?.base) throw new Error("Missing CI Base");

			const base = join(root, ".forge/bases", record.base.hash);
			const bytes = await readFile(base, "utf8");
			const local = bytes.replace("obsolete", "local");
			await writeFile(join(root, ci), local);

			expect(await run(root, [...only, "--accept-forge"])).toMatchObject({
				written: [editor],
			});

			expect(await readFile(join(root, ci), "utf8")).toBe(local);
			expect((await readLockfile(root)).artifacts[id]).toEqual(record);
			expect(await readFile(base, "utf8")).toBe(bytes);

			const clean = await forgeWithoutWrites(workspace, [
				...only,
				"--check",
				"--json",
			]);

			expect(clean.exitCode, clean.output).toBe(0);
			const pending = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
			]);

			expect(pending.exitCode, pending.output).toBe(2);
			expect(pending.output).toContain(ci);
			await run(root, ["update", "--only", "github-ci", "--keep-user"]);
			expect(await readFile(join(root, ci), "utf8")).toBe(local);

			const patch = join(root, ".forge/declined", `${ci}.diff`);
			const declined = await readFile(patch, "utf8");
			await run(root, only);
			expect(await readFile(patch, "utf8")).toBe(declined);

			await run(root, ["update", "--only=github-ci", "--accept-forge"]);
			expect(await pathExists(patch)).toBe(false);
		});
	});

	it("refuses a shared catalog change and a state migration before writing", async () => {
		await withScenarioWorkspace("only-catalog", async (workspace) => {
			await seedProject(workspace, acme);
			await plantVersion(workspace, "pnpm-workspace.yaml", "vitest", {
				base: "0.0.1",
				project: "0.0.1",
			});

			const args = ["update", "--only", "vitest", "--accept-forge"];
			const refusal = await forgeWithoutWrites(workspace, args);
			expect(refusal.exitCode, refusal.output).toBe(1);
			expect(refusal.output).toContain("pnpm");

			const path = join(workspace.projectRoot, ".forge/manifest.json");
			const manifest = await readJson<Record<string, unknown>>(path);
			await writeJson(path, { ...manifest, schemaVersion: 1 });
			const migration = await forgeWithoutWrites(workspace, [...args]);

			expect(migration.exitCode, migration.output).toBe(1);
			expect(migration.output).toContain("without --only");
		});
	});

	it("previews add, remove and update without writing", async () => {
		await withScenarioWorkspace("preview-lists", async (workspace) => {
			await seedProject(workspace, acme);

			const added = await forgeWithoutWrites(workspace, [
				"add",
				"drizzle",
				"--dry-run",
			]);

			expect(added.exitCode, added.output).toBe(0);
			expect(added.output).toContain("It would write:");
			expect(added.output).toContain("packages/db/package.json");
			expect(added.output).toContain("Nothing was written.");

			const removed = await forgeWithoutWrites(workspace, [
				"remove",
				"vitest",
				"--dry-run",
			]);

			expect(removed.exitCode, removed.output).toBe(0);
			expect(removed.output).toContain("It would remove:");
			expect(removed.output).toContain("apps/web/vitest.config.ts");

			const updated = await forgeWithoutWrites(workspace, [
				"update",
				"--dry-run",
			]);

			expect(updated.exitCode, updated.output).toBe(0);
			expect(updated.output).toContain(
				"forge update wouldn't change any of your files.",
			);
		});
	});

	it("exits 2 when an edit stops add, in a preview and a real run", async () => {
		await withScenarioWorkspace("preview-edited", async (workspace) => {
			await seedProject(workspace, acme);
			await editTranspilePackages(workspace.projectRoot);

			for (const args of [
				["add", "drizzle", "--dry-run"],
				["add", "drizzle"],
			]) {
				const result = await forgeWithoutWrites(workspace, args);
				expect(result.exitCode, result.output).toBe(2);
				expect(result.output).toContain("apps/web/next.config.ts");
				expect(result.output).toContain("--keep-user");
			}

			const unknown = await forgeWithoutWrites(workspace, [
				"add",
				"no-such-addon",
			]);

			expect(unknown.exitCode, unknown.output).toBe(1);
		});
	});

	it("prints a conflict's three values and exits 2", async () => {
		await withScenarioWorkspace("preview-conflict", async (workspace) => {
			await seedProject(workspace, acme);
			await pinDatabaseDependency(workspace.projectRoot);

			const result = await forgeWithoutWrites(workspace, [
				"add",
				"drizzle",
				"--dry-run",
			]);

			expect(result.exitCode, result.output).toBe(2);
			expect(result.output).toContain(
				'apps/web/package.json -> dependencies["@acme/db"]: base was missing, user has "1.0.0", and forge wants "workspace:*".',
			);
		});
	});

	it("checks only project changes on a fresh checkout", async () => {
		await withScenarioWorkspace("preview-check", async (source) => {
			await seedProject(source, withEnv);
			expect(await pathExists(join(source.projectRoot, ".env"))).toBe(true);

			await expectRun(source, "git", ["init", "-q"]);
			await commitFixture(source);

			const projectRoot = join(source.workspaceRoot, "checkout");
			await expectRun(source, "git", ["clone", "-q", ".", projectRoot]);
			const workspace = { ...source, projectRoot };
			expect(await pathExists(join(projectRoot, ".env"))).toBe(false);

			const check = ["update", "--check", "--json"];
			const clean = await forgeWithoutWrites(workspace, check);
			expect(clean.exitCode, clean.output).toBe(0);
			expect(JSON.parse(clean.stdout)).toMatchObject({
				status: "preview",
				written: [],
				removed: [],
				moved: [],
				conflicts: [],
				refusals: [],
				next: null,
			});

			const current = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
			]);

			expect(current.exitCode, current.output).toBe(0);
			expect(current.output).toContain("This project is up to date.");

			const both = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
				"--dry-run",
			]);

			expect(both.exitCode, both.output).toBe(1);

			for (const path of [".env.example", "apps/web/vitest.config.ts"]) {
				await rm(join(projectRoot, path));
				const missing = await forgeWithoutWrites(workspace, check);
				expect(missing.exitCode, missing.output).toBe(2);
				expect(JSON.parse(missing.stdout)).toMatchObject({
					status: "preview",
					written: [path],
					next: "forge update",
				});

				await expectRun(workspace, "git", ["restore", "--", path]);
			}

			await rm(join(projectRoot, "apps/web/vitest.config.ts"));
			const stale = await forgeWithoutWrites(workspace, ["update", "--check"]);
			expect(stale.exitCode, stale.output).toBe(2);
			expect(stale.output).toContain("forge update would make 1 change.");
			expect(stale.output).toContain("apps/web/vitest.config.ts");

			const kept = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
				"--keep-user",
			]);

			expect(kept.exitCode, kept.output).toBe(2);
			expect(kept.output).toContain(
				"Run forge update --keep-user to apply it.",
			);
		});
	});

	it("previews and creates a missing local .env only once", async () => {
		await withScenarioWorkspace("preview-env", async (workspace) => {
			await seedProject(workspace, withEnv);
			const { projectRoot, workspaceRoot } = workspace;
			const env = join(projectRoot, ".env");
			await rm(env);

			const dryRun = await forgeWithoutWrites(workspace, [
				"update",
				"--dry-run",
				"--json",
			]);

			expect(dryRun.exitCode, dryRun.output).toBe(0);
			expect(JSON.parse(dryRun.stdout)).toMatchObject({
				status: "preview",
				written: [".env"],
				next: "forge update",
			});

			await updateProject(projectRoot);
			const initial = await readFile(env, "utf-8");
			const secret = "local-only-test-value";
			const edited = `${initial}\nAUTH_SECRET=${secret}\r\n`;
			await writeFile(env, edited);

			const checked = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
				"--json",
			]);

			expect(checked.exitCode, checked.output).toBe(0);
			expect(checked.output).not.toContain(secret);

			const applied = await tryRunForge(projectRoot, ["update"], {
				workspaceRoot,
			});

			expect(applied.exitCode, applied.stderr).toBe(0);
			expect(applied.stdout + applied.stderr).not.toContain(secret);
			expect(await readFile(env, "utf-8")).toBe(edited);

			const state = await readdir(join(projectRoot, ".forge"), {
				recursive: true,
				withFileTypes: true,
			});

			for (const entry of state) {
				if (!entry.isFile()) continue;

				const contents = await readFile(
					join(entry.parentPath, entry.name),
					"utf-8",
				);

				expect(contents).not.toContain(secret);
			}
		});
	});

	it("leaves an older recorded CLI version alone during checks", async () => {
		await withScenarioWorkspace("preview-version", async (workspace) => {
			await seedProject(workspace, acme);
			const path = join(workspace.projectRoot, ".forge/manifest.json");
			const manifest = await readJson<{ cliVersion: string }>(path);
			await writeJson(path, { ...manifest, cliVersion: "0.0.1" });

			const result = await forgeWithoutWrites(workspace, [
				"update",
				"--check",
				"--json",
			]);

			expect(result.exitCode, result.output).toBe(0);
			expect(JSON.parse(result.stdout)).toMatchObject({
				status: "preview",
				written: [],
				next: null,
			});
		});
	});

	it("refuses to preview a linter switch", async () => {
		await withScenarioWorkspace("preview-switch", async (workspace) => {
			await seedProject(workspace, { ...acme, linter: "biome" });

			const result = await forgeWithoutWrites(workspace, [
				"add",
				"oxc",
				"--dry-run",
			]);

			expect(result.exitCode, result.output).toBe(1);
			expect(result.output).toContain("can't preview it");
		});
	});
});

async function replay(workspace: ScenarioProject, content: string) {
	const { workspaceRoot, projectRoot } = workspace;
	const twin = join(workspaceRoot, "twin");
	await cp(projectRoot, twin, { recursive: true });

	const patch = join(workspaceRoot, "update.patch");
	await writeFile(patch, content);
	await expectRun({ ...workspace, projectRoot: twin }, "git", ["apply", patch]);

	return twin;
}

describe("update --diff", () => {
	it("previews tracked files in a folder move as deletions and additions", async () => {
		await withScenarioWorkspace("preview-move", async (workspace) => {
			await seedProject(workspace, acme);
			const { projectRoot } = workspace;
			const app = join(projectRoot, "apps/web");
			await appendFile(
				join(app, "app/page.tsx"),
				"\nexport const local = true;\n",
			);

			await writeFile(join(app, "custom.txt"), "custom text");
			await writeFile(join(app, "empty.txt"), "");
			await writeFile(join(app, "public.xml"), "<server>local</server>\n");
			await writeFile(
				join(app, "server.xml"),
				"<server>context-sentinel</server>\n<password>xml-sentinel</password>\n",
			);

			await writeFile(
				join(app, "client.xml"),
				'<app:accessToken type="text">\nclient-sentinel\n</app:accessToken>\n',
			);

			await writeFile(
				join(app, "ci.yml"),
				`TURBO_TOKEN: \${{ secrets.TURBO_TOKEN }}\n`,
			);

			await writeFile(join(app, "run.sh"), "echo ok\n", { mode: 0o755 });
			await writeFile(join(app, ".dev.vars"), "CUSTOM=worker-sentinel\n");
			await writeFile(join(app, ".netrc"), "machine private-sentinel\n");
			await writeFile(join(app, ".pgpass"), "db:5432:*:user:db-sentinel\n");

			await writeFile(
				join(app, "config.ini"),
				"SECRET_KEY_BASE=key-sentinel\n",
			);

			await writeFile(
				join(app, "settings.json"),
				JSON.stringify({ apiKey: "config-sentinel" }),
			);

			await writeFile(join(app, "data.bin"), "\0binary-sentinel");
			await writeFile(join(app, ".env.example"), "NAME=env-sentinel\n");
			await mkdir(join(app, ".forge"));
			await writeFile(join(app, ".forge/private"), "state-sentinel");
			await expectRun(workspace, "git", ["init", "-q"]);
			await expectRun(workspace, "git", [
				"add",
				"-f",
				"apps/web/.env.example",
				"apps/web/.dev.vars",
				"apps/web/.netrc",
				"apps/web/.pgpass",
				"apps/web/.forge/private",
			]);

			await commitFixture(workspace);

			const path = join(projectRoot, ".forge/manifest.json");
			const manifest = await readJson<Manifest>(path);
			await writeJson(path, {
				...manifest,
				config: { ...manifest.config, webName: "site" },
			});

			const result = await forgeWithoutWrites(workspace, [
				"update",
				"--diff",
				"--json",
			]);

			expect(result.exitCode, result.output).toBe(0);
			expect(result.output).not.toContain("sentinel");
			const diff: { patch: string } = JSON.parse(result.stdout);
			expect(diff).toMatchObject({
				moved: [{ from: "apps/web", to: "apps/site" }],
				kept: expect.arrayContaining(["apps/site/app/page.tsx"]),
				omitted: expect.arrayContaining([
					{ path: "apps/web/.netrc", reason: "possible credentials" },
					{ path: "apps/web/.pgpass", reason: "possible credentials" },
					{ path: "apps/web/.env.example", reason: "environment file" },
					{ path: "apps/web/.forge/private", reason: "private state" },
					{ path: "apps/web/data.bin", reason: "binary file" },
					{ path: "apps/web/.dev.vars", reason: "environment file" },
					{ path: "apps/web/config.ini", reason: "possible credentials" },
					{ path: "apps/web/settings.json", reason: "possible credentials" },
					{ path: "apps/web/server.xml", reason: "possible credentials" },
					{ path: "apps/web/client.xml", reason: "possible credentials" },
				]),
			});

			const moved = [
				"custom.txt",
				"public.xml",
				"ci.yml",
				"empty.txt",
				"run.sh",
				"package.json",
				"vitest.config.ts",
			];

			for (const file of moved) {
				expect(diff.patch).toContain(`--- a/apps/web/${file}\n+++ /dev/null`);
				expect(diff.patch).toContain(`--- /dev/null\n+++ b/apps/site/${file}`);
			}

			const twin = await replay(workspace, diff.patch);
			await updateProject(projectRoot);
			expect(await pathExists(join(twin, "apps/web/custom.txt"))).toBe(false);
			expect((await stat(join(twin, "apps/site/run.sh"))).mode & 0o111).toBe(
				0o111,
			);

			for (const file of moved)
				expect(await readFile(join(twin, "apps/site", file))).toEqual(
					await readFile(join(projectRoot, "apps/site", file)),
				);
		});
	});

	it("replays the final merge on a twin without overwriting local edits", async () => {
		await withScenarioWorkspace("preview-diff", async (workspace) => {
			await seedProject(workspace, acme);

			const { projectRoot } = workspace;
			const catalog = "pnpm-workspace.yaml";
			const layout = "apps/web/app/layout.tsx";
			const page = "apps/web/app/page.tsx";
			const missing = "apps/web/vitest.config.ts";
			await plantVersion(workspace, catalog, "next", {
				base: "12.0.0",
				project: "12.0.0",
			});

			const original = await readFile(join(projectRoot, layout), "utf8");
			const earlier = await plantBase(
				workspace,
				layout,
				(text) => `import "./old.css";\n${text}`,
			);

			const local = "\nexport const local = true;\n";
			await writeFile(join(projectRoot, layout), `\uFEFF${earlier}${local}`);
			await writeFile(
				join(projectRoot, page),
				"export default function Page() { return null; }\n",
			);

			await rm(join(projectRoot, missing));

			const preview = await forgeWithoutWrites(workspace, ["update", "--diff"]);
			expect(preview.exitCode, preview.output).toBe(0);
			expect(preview.stdout).toContain(`--- a/${catalog}\n+++ b/${catalog}`);
			expect(preview.stdout).toContain('-\uFEFFimport "./old.css";');
			expect(preview.stdout).toContain(`--- /dev/null\n+++ b/${missing}`);

			expect(preview.stdout).not.toContain(page);
			expect(preview.stderr).toContain(page);

			const json = await forgeWithoutWrites(workspace, [
				"update",
				"--dry-run",
				"--diff",
				"--json",
			]);

			expect(json.exitCode, json.output).toBe(0);
			expect(JSON.parse(json.stdout)).toMatchObject({
				forgeResultVersion: 1,
				status: "preview",
				patch: preview.stdout,
				kept: expect.arrayContaining([page]),
				omitted: [],
			});

			const twin = await replay(workspace, preview.stdout);
			await updateProject(projectRoot);

			expect(await readFile(join(projectRoot, layout), "utf8")).toBe(
				`\uFEFF${original}${local}`,
			);

			for (const path of [catalog, layout, missing, page])
				expect(await readFile(join(twin, path)), path).toEqual(
					await readFile(join(projectRoot, path)),
				);
		});
	});

	it("withholds whole files and conflict values on both streams", async () => {
		await withScenarioWorkspace("preview-withheld", async (workspace) => {
			await seedProject(workspace, withEnv);
			const { projectRoot } = workspace;
			const catalog = "pnpm-workspace.yaml";
			const path = join(projectRoot, catalog);
			await plantVersion(workspace, catalog, "next", {
				base: "12.0.0",
				project: "12.0.0",
			});

			await appendFile(
				path,
				"\n# context-sentinel\n# API_KEY=credential-sentinel\n",
			);

			await rm(join(projectRoot, ".env"));
			await rm(join(projectRoot, ".env.example"));

			for (const flags of [[], ["--json"]]) {
				const result = await forgeWithoutWrites(workspace, [
					"update",
					"--diff",
					...flags,
				]);

				expect(result.exitCode, result.output).toBe(0);
				expect(result.output).not.toContain("sentinel");
				expect(result.stderr).toContain("possible credentials");

				if (flags.length)
					expect(JSON.parse(result.stdout)).toMatchObject({
						patch: "",
						omitted: expect.arrayContaining([
							{ path: catalog, reason: "possible credentials" },
							{ path: ".env.example", reason: "environment file" },
							{ path: ".env", reason: "environment file" },
						]),
					});
				else expect(result.stdout).toBe("");
			}

			await plantVersion(workspace, catalog, "next", {
				base: "12.1.0",
				project: "12.0.0-conflict-sentinel",
			});

			const conflict = await forgeWithoutWrites(workspace, [
				"update",
				"--diff",
				"--json",
			]);

			expect(conflict.exitCode, conflict.output).toBe(2);
			expect(conflict.output).not.toContain("sentinel");
			expect(JSON.parse(conflict.stdout)).toMatchObject({
				status: "refused",
				conflicts: [{ path: catalog, user: null, base: null, forge: null }],
			});

			expect(JSON.parse(conflict.stdout)).not.toHaveProperty("patch");

			const clash = await forgeWithoutWrites(workspace, [
				"update",
				"--diff",
				"--check",
			]);

			expect(clash.exitCode, clash.output).toBe(1);
		});
	});
});

describe("forge detach", () => {
	const path = ".vscode/settings.json";
	const sibling = ".vscode/extensions.json";
	const lock = ".forge/lock.json";
	const bytes = "edited settings\r\n";

	it("hands off a file across checkouts, updates and reinstalls", async () => {
		await withScenarioWorkspace("detach", async (source) => {
			await seedProject(source, { ...acme, addons: ["vscode"] });
			const root = source.projectRoot;
			await writeFile(join(root, path), bytes);

			const command = ["detach", path, "--json"];
			const preview = await forgeWithoutWrites(source, [
				...command,
				"--dry-run",
			]);

			expect(preview.exitCode, preview.output).toBe(0);
			const change = {
				forgeResultVersion: 1,
				command: "detach",
				detached: [path],
				written: [lock],
			};

			expect(JSON.parse(preview.stdout)).toMatchObject({
				...change,
				status: "preview",
			});

			const before = await projectTree(root);
			const result = await tryRunForge(root, command, {
				workspaceRoot: source.workspaceRoot,
			});

			expect(result.exitCode, result.stderr).toBe(0);
			expect(JSON.parse(result.stdout)).toMatchObject({
				...change,
				status: "done",
			});

			const after = await projectTree(root);
			expect(after[lock]).not.toBe(before[lock]);
			expect({ ...after, [lock]: before[lock] }).toEqual(before);

			const repeat = await forgeWithoutWrites(source, command);
			expect(repeat.exitCode, repeat.output).toBe(0);
			expect(JSON.parse(repeat.stdout)).toMatchObject({
				detached: [],
				written: [],
			});

			await expectRun(source, "git", ["init", "-q"]);
			await commitFixture(source);
			const projectRoot = join(source.workspaceRoot, "clone");
			await expectRun(source, "git", ["clone", "-q", ".", projectRoot]);
			const checkout = { ...source, projectRoot };
			const inspect = await forgeWithoutWrites(checkout, [
				"inspect",
				path,
				"--json",
			]);

			expect(JSON.parse(inspect.stdout)).toMatchObject({
				files: [{ path, policy: "user", detached: true, status: "modified" }],
			});

			const extensions = join(projectRoot, sibling);
			const original = await readFile(extensions, "utf8");
			await rm(extensions);

			for (const present of [true, false]) {
				const settings = join(projectRoot, path);
				if (!present) await rm(settings);

				for (const args of [
					["update", "--only", "vscode", "--accept-forge"],
					["update"],
					["update", "--accept-forge"],
					["remove", "vscode", "--yes"],
					["add", "vscode"],
				]) {
					const run = await tryRunForge(projectRoot, [...args, "--json"], {
						workspaceRoot: source.workspaceRoot,
					});

					expect(run.exitCode, run.stdout + run.stderr).toBe(0);

					if (present) expect(await readFile(settings, "utf8")).toBe(bytes);
					else expect(await pathExists(settings)).toBe(false);

					if (args[0] === "remove")
						expect(await pathExists(extensions)).toBe(false);
					else expect(await readFile(extensions, "utf8")).toBe(original);
				}
			}

			const check = await forgeWithoutWrites(checkout, [
				"update",
				"--check",
				"--json",
			]);

			expect(check.exitCode, check.output).toBe(0);
		});
	});

	it("refuses unsafe paths, shared surfaces, groups and state without changes", async () => {
		await withScenarioWorkspace("detach-invalid", async (workspace) => {
			await seedProject(workspace, {
				...emailBaselineConfig,
				addons: ["vitest", "vscode"],
			});

			const root = workspace.projectRoot;
			const reject = async (...args: string[]) => {
				const result = await forgeWithoutWrites(workspace, [
					"detach",
					...args,
					"--json",
				]);

				expect(result.exitCode, args.join(" ")).not.toBe(0);
				expect(JSON.parse(result.stdout)).toMatchObject({
					status: "error",
					written: [],
				});

				return result.output;
			};

			for (const file of [
				"../forge.config.json",
				join(root, path),
				`.vscode/../${path}`,
				".vscode",
				".vscode/*",
				"package.json",
				"apps/web/forge.json",
				lock,
				".forge/manifest.json",
			])
				await reject(file);

			await reject(path, sibling);
			expect(await reject("pnpm-workspace.yaml")).toContain(
				"shared dependency catalog",
			);

			expect(await reject("packages/email/src/layout.tsx")).toContain(
				"starter group",
			);

			await rm(join(root, path));
			await symlink(
				join(workspace.workspaceRoot, "forge.config.json"),
				join(root, path),
			);

			expect(await reject(path)).toContain("symlink");
			await rm(join(root, ".vscode"), { recursive: true });
			await symlink(workspace.workspaceRoot, join(root, ".vscode"));
			expect(await reject(sibling)).toContain("symlink");
		});
	});
});

describe("forge inspect", () => {
	it("reports recorded ownership and local edits without running project code", async () => {
		await withScenarioWorkspace("inspect", async (workspace) => {
			const root = workspace.projectRoot;
			await seedProject(workspace, {
				platforms: ["web", "mobile"],
				web: "nextjs",
				mobile: "expo",
				addons: ["vitest", "vscode"],
			});

			const page = "apps/web/app/page.tsx";
			const source = "apps/web/src/local.ts";
			const missing = "apps/web/vitest.config.ts";
			const settings = ".vscode/settings.json";
			const { id } = await readJson<{ id: string }>(
				join(root, "apps/web/forge.json"),
			);

			const mobile = await readJson<{ id: string }>(
				join(root, "apps/mobile/forge.json"),
			);

			await writeFile(join(root, page), "throw new Error('private starter')");
			await writeFile(join(root, source), "private source");
			await writeFile(
				join(root, "apps/web/next.config.ts"),
				"throw new Error('private config')",
			);

			await rm(join(root, missing));
			const extensions = ".vscode/extensions.json";
			const original = await readFile(join(root, extensions));
			await writeFile(
				join(root, extensions),
				Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), original]),
			);

			async function inspect(...paths: string[]) {
				const result = await forgeWithoutWrites(workspace, [
					"inspect",
					...paths,
					"--json",
				]);

				expect(result.exitCode, result.output).toBe(0);
				expect(result.output).not.toContain("private");
				const report: { forgeInspectVersion: number; files: InspectedFile[] } =
					JSON.parse(result.stdout);

				expect(report.forgeInspectVersion).toBe(1);

				return report.files;
			}

			const files = await inspect();
			expect(files).toContainEqual(
				expect.objectContaining({ path: extensions, status: "modified" }),
			);

			const lock = await readLockfile(root);
			expect(files.map((file) => file.path)).toEqual(
				Object.values(lock.artifacts)
					.map((artifact) => artifact.path)
					.sort(),
			);

			for (const expected of [
				{
					path: ".env.example",
					contributors: ["expo/base"],
					targets: [`module:${mobile.id}`],
					policy: "shared",
					status: "unchanged",
				},
				{
					path: "apps/web/package.json",
					contributors: ["nextjs/base", "vitest"],
					targets: [`module:${id}`, "project"],
					policy: "shared",
					status: "unchanged",
				},
				{
					path: settings,
					contributors: ["vscode"],
					targets: ["project"],
					policy: "managed",
					status: "unchanged",
				},
				{
					path: page,
					contributors: ["nextjs/base"],
					targets: [`module:${id}`],
					policy: "starter",
					status: "modified",
				},
				{
					path: missing,
					contributors: ["vitest"],
					targets: ["project"],
					policy: "managed",
					status: "missing",
				},
			]) {
				expect(files).toContainEqual(expected);
				expect(await inspect(`./${expected.path}`)).toEqual([expected]);
			}

			const alias = settings.toUpperCase();
			if (await pathExists(join(root, alias)))
				expect(await inspect(alias)).toEqual(await inspect(settings));

			expect(await inspect(source)).toEqual([
				{
					path: source,
					contributors: [],
					targets: [],
					policy: "unmanaged",
					status: "unknown",
				},
			]);

			const human = await forgeWithoutWrites(workspace, ["inspect", page]);
			expect(human.exitCode, human.output).toBe(0);
			expect(human.stdout).toContain("nextjs/base");
			expect(human.stdout).toContain("modified");
			expect(human.stdout).toContain("preserves your edits");

			await writeFile(join(root, extensions), original);
			await updateProject(root);
			expect(await inspect(page)).toMatchObject([
				{ policy: "user", status: "modified" },
			]);
		});
	});

	it("refuses directories, escapes, symlinks and invalid state without leaking data", async () => {
		await withScenarioWorkspace("inspect-invalid", async (workspace) => {
			const { projectRoot: root, workspaceRoot } = workspace;
			await seedProject(workspace, { web: "nextjs" });

			async function refuses(...paths: string[]) {
				const result = await forgeWithoutWrites(workspace, [
					"inspect",
					...paths,
					"--json",
				]);

				expect(result.exitCode, result.output).toBe(1);
				expect(result.stdout).toBe("");
				expect(result.stderr).not.toContain("private value");
			}

			await refuses("apps");
			await refuses("../outside");
			await refuses("package.json", "README.md");

			const outside = join(workspaceRoot, "outside");
			await writeFile(outside, "private value");
			await symlink(workspaceRoot, join(root, "link"));
			await refuses("link/outside");

			const readme = join(root, "README.md");
			await rm(readme);
			await symlink(outside, readme);
			await refuses();
			await rm(readme);

			const lock = join(root, ".forge/lock.json");
			await writeFile(outside, await readFile(lock));
			await writeJson(lock, {
				schemaVersion: 2,
				artifacts: {
					"project:file:../outside": {
						definitionIds: ["root"],
						hash: "0".repeat(64),
					},
				},
			});

			await refuses();

			await writeFile(lock, "private value");
			await refuses("package.json");

			await rm(lock);
			await symlink(outside, lock);
			await refuses();
		});
	});
});
