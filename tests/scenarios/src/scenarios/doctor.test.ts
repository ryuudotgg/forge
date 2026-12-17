import { readFile, rm, symlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { productionHonoConfig } from "../smoke-configs";
import {
	forgeCliPath,
	projectTree,
	readJson,
	readLockfile,
	runCommand,
	type ScenarioProject,
	seedProject,
	tryRunForge,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const sentinel = "doctor-must-keep-this-private";

async function doctor({ projectRoot, workspaceRoot }: ScenarioProject) {
	const hook = join(workspaceRoot, "offline.cjs");
	await writeFile(
		hook,
		`
const deny = () => process.exit(89);
require("node:net").Socket.prototype.connect = deny;
globalThis.fetch = deny;
const child = require("node:child_process");
for (const key of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"])
	child[key] = deny;

require("node:module").syncBuiltinESMExports();
`,
	);

	return async (
		status: number,
		args: string[] = [],
		env: NodeJS.ProcessEnv = {},
	) => {
		const before = await projectTree(projectRoot);
		const result = await tryRunForge(projectRoot, ["doctor", ...args], {
			workspaceRoot,
			env: {
				NODE_OPTIONS: `--require="${hook}"`,
				WORKER_SECRET: undefined,
				...env,
			},
		});

		const output = result.stdout + result.stderr;
		expect(output).not.toContain(sentinel);
		expect(result.exitCode, output).toBe(status);
		expect(await projectTree(projectRoot)).toEqual(before);
		return result.stdout;
	};
}

it("checks selected local settings only, without sourcing the env file", async () => {
	await withScenarioWorkspace("doctor-worker", async (workspace) => {
		await seedProject(workspace, { web: "nextjs", addons: ["worker"] });
		const { projectRoot: root, workspaceRoot } = workspace;
		const run = await doctor(workspace);
		const clean = { forgeDoctorVersion: 1, findings: [] };
		const file = ["--json", "--env-file", ".env"];
		await writeFile(
			join(root, ".env"),
			`NODE_OPTIONS=--require=./must-not-load.cjs\nWORKER_SECRET="${sentinel}"\nOTHER=$(touch executed)\n`,
		);

		const direct = await runCommand(forgeCliPath, ["doctor", ...file], {
			cwd: root,
			env: { WORKER_SECRET: undefined, NODE_OPTIONS: undefined },
		});

		expect(direct.exitCode, direct.stderr).toBe(0);
		expect(JSON.parse(direct.stdout)).toEqual(clean);

		const missing = JSON.parse(await run(2, ["--json"]));
		expect(missing).toEqual({
			forgeDoctorVersion: 1,
			findings: [
				{
					code: "missing-env",
					severity: "error",
					path: "apps/worker",
					message: expect.stringContaining("WORKER_SECRET"),
					action: expect.stringContaining("--env-file"),
				},
			],
		});

		expect(JSON.parse(await run(0, file))).toEqual(clean);
		expect(
			JSON.parse(await run(2, file, { WORKER_SECRET: "" })).findings,
		).toMatchObject([
			{ code: "missing-env", action: expect.stringContaining("overrides") },
		]);

		await rm(join(root, ".env"));
		expect(
			JSON.parse(await run(0, ["--json"], { WORKER_SECRET: sentinel })),
		).toEqual(clean);

		const outside = join(workspaceRoot, "private");
		await writeFile(outside, `WORKER_SECRET=${sentinel}`);
		await symlink(outside, join(root, "link"));
		await symlink(workspaceRoot, join(root, "parent"));

		await writeFile(join(root, "large"), "x".repeat(256 * 1024 + 1));

		for (const path of [
			"large",
			"../private",
			outside,
			"link",
			"parent/private",
			".env",
		])
			await run(1, ["--env-file", path]);

		await run(1, ["--env-file"]);
		await run(1, ["extra"]);
	});
});

it("checks local database and auth settings and skips production requirements", async () => {
	await withScenarioWorkspace("doctor-hono", async (workspace) => {
		await seedProject(workspace, {
			...productionHonoConfig,
			addons: ["redis-cache"],
		});

		const run = await doctor(workspace);
		const env = {
			AUTH_SECRET: sentinel.repeat(2),
			APP_ORIGIN: "http://localhost:3001",
			DATABASE_URL: "file:./dev.db",
			WEB_URL: "http://localhost:3000",
			REDIS_URL: undefined,
			VITE_SERVER_URL: undefined,
		};

		expect(JSON.parse(await run(0, ["--json"], env)).findings).toEqual([]);

		const invalid = JSON.parse(
			await run(2, ["--json"], {
				...env,
				DATABASE_URL: `file:./data/../../${sentinel}.db`,
				WEB_URL: `file:///tmp/${sentinel}`,
				APP_ORIGIN: `ftp://${sentinel}`,
			}),
		);

		for (const key of ["DATABASE_URL", "WEB_URL", "APP_ORIGIN"])
			expect(invalid.findings).toContainEqual(
				expect.objectContaining({
					code: "missing-env",
					message: `${key} is invalid.`,
				}),
			);

		const report = JSON.parse(
			await run(2, ["--json"], {
				...env,
				AUTH_SECRET: sentinel,
				DATABASE_URL: "",
				WEB_URL: undefined,
			}),
		);

		expect(report.findings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: "missing-env",
					path: "packages/db",
					message: expect.stringContaining("DATABASE_URL"),
				}),
				expect.objectContaining({
					code: "missing-env",
					path: "packages/auth",
					message: expect.stringContaining("AUTH_SECRET"),
				}),
				expect.objectContaining({
					code: "missing-env",
					path: "apps/server",
					message: expect.stringContaining("WEB_URL"),
				}),
			]),
		);
	});
});

it("checks peer ranges against the module install and reports only provable conflicts", async () => {
	await withScenarioWorkspace("doctor-peers", async (workspace) => {
		await seedProject(workspace, { web: "nextjs" });
		const root = workspace.projectRoot;
		const run = await doctor(workspace);

		const json = ["--json"];
		const clean = { forgeDoctorVersion: 1, findings: [] };
		expect(JSON.parse(await run(0, json))).toEqual(clean);

		const web = join(root, "apps/web");
		const consumer = join(web, "node_modules/next/package.json");
		const peer = join(web, "node_modules/react/package.json");
		await writeJson(consumer, {
			peerDependencies: {
				react: "^19.0.0",
				optional: "*",
				"drizzle-orm": ">=0.41.0",
			},
			peerDependenciesMeta: { optional: { optional: true } },
		});

		await writeJson(peer, { version: "19.9.9" });
		await writeJson(join(web, "node_modules/drizzle-orm/package.json"), {
			version: "1.0.0-rc.5-ab785fc",
		});

		await symlink(
			join(root, "tooling/tsconfig"),
			join(web, "node_modules/linked-tool"),
		);

		const modulePath = join(web, "package.json");
		const module = await readJson<{ dependencies: Record<string, string> }>(
			modulePath,
		);

		module.dependencies["linked-tool"] = "workspace:*";
		await writeJson(modulePath, module);
		expect(JSON.parse(await run(0, json))).toEqual(clean);

		await writeJson(consumer, {
			peerDependencies: { react: `file:${sentinel}` },
		});

		expect(JSON.parse(await run(0, json)).findings).toMatchObject([
			{
				code: "unverified",
				severity: "warning",
				path: "apps/web/package.json",
			},
		]);

		await rm(peer);
		const workspaceFile = join(root, "pnpm-workspace.yaml");
		await writeFile(
			workspaceFile,
			"catalogs:\n  default:\n    react: 19.9.9\n",
		);

		module.dependencies.react = "catalog:";
		await writeJson(modulePath, module);
		await writeJson(consumer, { peerDependencies: { react: "^19.0.0" } });
		expect(JSON.parse(await run(0, json))).toEqual(clean);

		await writeFile(workspaceFile, "catalog: [");
		expect(JSON.parse(await run(2, json)).findings).toContainEqual(
			expect.objectContaining({
				code: "invalid-config",
				path: "pnpm-workspace.yaml",
			}),
		);

		await writeFile(workspaceFile, "catalog:\n  react: ^19.0.0\n");
		await writeJson(consumer, { peerDependencies: { react: "^18.0.0" } });
		const path = join(root, "package.json");
		const pkg = await readJson<Record<string, unknown>>(path);
		await writeJson(path, {
			...pkg,
			packageManager: "yarn@4.0.0",
			engines: { node: ">=999", pnpm: "^12.0.0" },
			scripts: { doctor: "touch executed" },
		});

		const report = JSON.parse(await run(2, json));
		expect(report.findings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: "incompatible-peer",
					path: "apps/web/package.json",
				}),
				expect.objectContaining({
					code: "manager-mismatch",
					action: expect.stringContaining("^12.0.0"),
					path: "package.json",
				}),
				expect.objectContaining({
					code: "unsupported-node",
					path: "package.json",
					action: expect.stringContaining(">=999"),
				}),
			]),
		);

		const human = await run(2);
		for (const {
			code,
			path: subject,
			severity,
			message,
			action,
		} of report.findings) {
			expect(severity).toBe("error");
			expect(action.length).toBeGreaterThan(0);

			for (const text of [code, subject, severity, message, action])
				expect(human).toContain(text);
		}
	});
});

it("distinguishes damaged state and pending publication without repairing either", async () => {
	await withScenarioWorkspace("doctor-state", async (workspace) => {
		await seedProject(workspace, { web: "nextjs" });
		const root = workspace.projectRoot;
		const run = await doctor(workspace);

		const manifest = join(root, ".forge/manifest.json");
		const original = await readFile(manifest);
		const state = await readJson<{
			config: Record<string, unknown>;
			modules: Record<string, { root?: string }>;
		}>(manifest);

		state.config.runtime = "bun";
		for (const module of Object.values(state.modules)) delete module.root;
		await writeJson(manifest, state);
		expect(JSON.parse(await run(0, ["--json"])).findings).toEqual([]);

		state.config.web = sentinel;
		await writeJson(manifest, state);
		expect(JSON.parse(await run(2, ["--json"])).findings).toMatchObject([
			{
				code: "invalid-config",
				path: ".forge/manifest.json",
				action: expect.stringMatching(/restore/i),
			},
		]);

		await writeFile(manifest, original);
		const lock = await readLockfile(root);
		const hash = Object.values(lock.artifacts).find((artifact) => artifact.base)
			?.base?.hash;

		if (!hash) throw new Error("Fixture Error: expected a comparison file.");

		const path = `.forge/bases/${hash}`;
		await rm(join(root, path));
		expect(JSON.parse(await run(2, ["--json"])).findings).toMatchObject([
			{ code: "missing-base", path, action: expect.stringMatching(/restore/i) },
		]);

		await writeFile(join(root, ".forge/lock.json"), sentinel);
		expect(JSON.parse(await run(2, ["--json"])).findings).toMatchObject([
			{
				code: "invalid-lock",
				path: ".forge/lock.json",
				action: expect.stringMatching(/restore/i),
			},
		]);

		const active = join(root, ".forge/command.lock");
		await writeJson(active, {
			pid: process.pid,
			host: hostname(),
			command: ["add", sentinel],
		});

		expect(JSON.parse(await run(0, ["--json"])).findings).toMatchObject([
			{ code: "unverified", action: expect.stringMatching(/wait/i) },
		]);

		const journal = join(root, ".forge/state.json");
		await writeFile(journal, sentinel);
		expect(JSON.parse(await run(0, ["--json"])).findings).toMatchObject([
			{ code: "unverified", path: ".forge/command.lock" },
		]);

		await rm(active);

		await writeJson(journal, {
			manifest: { schemaVersion: 2, cliVersion: "999.0.0" },
			lockfile: { schemaVersion: 2 },
		});

		expect(JSON.parse(await run(2, ["--json"])).findings).toMatchObject([
			{
				code: "interrupted-run",
				action: expect.stringMatching(/newer release/i),
			},
		]);

		await writeJson(journal, {
			lockfile: { schemaVersion: 999 },
			manifest: { schemaVersion: 999 },
		});

		expect(JSON.parse(await run(2, ["--json"])).findings).toMatchObject([
			{
				code: "interrupted-run",
				action: expect.stringMatching(/newer release/i),
			},
		]);

		await writeFile(journal, Buffer.from([0xff]));
		expect(JSON.parse(await run(2, ["--json"])).findings).toMatchObject([
			{
				code: "invalid-lock",
				path: ".forge/state.json",
				action: expect.stringContaining("UTF-8"),
			},
		]);

		await writeFile(journal, sentinel);
		expect(JSON.parse(await run(2, ["--json"])).findings).toMatchObject([
			{
				code: "interrupted-run",
				path: ".forge/state.json",
				action: expect.stringMatching(/restore.*remove/i),
			},
		]);
	});
});
