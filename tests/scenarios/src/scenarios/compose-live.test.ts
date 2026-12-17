import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { composeProjects } from "../docker-configs";
import {
	createProject,
	expectRun,
	runCommand,
	withScenarioWorkspace,
} from "../utils/harness";
import { reservePort, withGeneratedServer } from "../utils/install-smoke";

const sqlProbe = `
import { Client } from "pg";
const client = new Client({connectionString: process.env.DATABASE_URL});
await client.connect();
if (process.env.SEED) {
	await client.query("CREATE TABLE sentinel (value text)");
	await client.query("INSERT INTO sentinel VALUES ($1)", [process.env.SEED]);
}
const result = await client.query("SELECT value FROM sentinel");
console.log(result.rows[0].value);
await client.end();
`;

const redisProbe = `
import { createClient } from "redis";
const client = createClient({url: process.env.REDIS_URL,socket:{reconnectStrategy:false}});
await client.connect();
if (process.env.SEED) await client.set("sentinel", process.env.SEED);
console.log(await client.get("sentinel"));
await client.close();
`;

describe.runIf(process.env.FORGE_DOCKER === "1")("Docker Compose", () => {
	it.each(composeProjects)(
		"persists $services and serves Hono",
		async ({ config, services }) => {
			await withScenarioWorkspace("compose-live", async (workspace) => {
				await createProject(workspace, config);
				await expectRun(workspace, "pnpm", ["install"]);
				await expectRun(workspace, "pnpm", ["--dir", "apps/server", "build"]);

				const cwd = workspace.projectRoot;
				const project = `forge-${randomUUID()}`;
				const password = randomUUID();

				const pg = await reservePort();
				const redis = await reservePort();
				const url = `postgresql://user:${password}@127.0.0.1:${pg}/postgres?sslmode=disable`;
				const env = {
					POSTGRES_PASSWORD: password,
					POSTGRES_PORT: String(pg),
					REDIS_PORT: String(redis),
					...(services.includes("postgres")
						? { DATABASE_URL: url, DATABASE_DIRECT_URL: url }
						: {}),
					...(services.includes("redis")
						? { REDIS_URL: `redis://127.0.0.1:${redis}` }
						: {}),
				};

				const run = (name: string, ...args: string[]) =>
					runCommand(
						"docker",
						["compose", "-p", name, "-f", "compose.yaml", ...args],
						{ cwd, env },
					);

				const compose = async (...args: string[]) => {
					const result = await run(project, ...args);
					expect(result.exitCode, result.stderr).toBe(0);
				};

				const sentinel = randomUUID();
				const checkData = async (seed?: string) => {
					for (const name of services) {
						const sql = name === "postgres";
						const result = await runCommand(
							process.execPath,
							["--input-type=module", "-e", sql ? sqlProbe : redisProbe],
							{
								cwd: join(cwd, sql ? "packages/db" : "apps/server"),
								env: { ...env, SEED: seed },
							},
						);

						expect(result.exitCode, result.stderr).toBe(0);
						expect(result.stdout.trim()).toBe(sentinel);
					}
				};

				try {
					await compose("up", "-d", "--wait");
					await checkData(sentinel);
					await compose("stop");
					await compose("start", "--wait");
					await checkData();

					if (services.length === 1) {
						const other = `${project}-busy`;
						try {
							const busy = await run(other, "up", "-d", "--wait");
							expect(busy.exitCode).not.toBe(0);
							expect(busy.stderr).toContain(
								String(services.includes("redis") ? redis : pg),
							);

							expect(busy.stderr).toMatch(
								/already (allocated|in use)|not available|bind/i,
							);

							await checkData();
						} finally {
							const cleanup = await run(other, "down", "--volumes");
							expect(cleanup.exitCode, cleanup.stderr).toBe(0);
						}
					}

					await compose("down");
					await compose("up", "-d", "--wait");
					await checkData();

					const port = String(await reservePort());
					const origin = `http://127.0.0.1:${port}`;
					await withGeneratedServer(
						cwd,
						{ ...env, PORT: port, WEB_URL: "http://localhost:3000" },
						origin,
						async () => {
							const response = await fetch(origin);
							expect(response.status).toBe(200);
							expect(await response.json()).toEqual({ ok: true });
						},
					);
				} finally {
					await compose("down", "--volumes");
				}
			});
		},
		180_000,
	);
});
