import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dockerBase } from "../docker-configs";
import {
	createProject,
	expectRun,
	removeAddon,
	runCommand,
	type ScenarioProject,
	withScenarioWorkspace,
} from "../utils/harness";
import { reservePort } from "../utils/install-smoke";

const probe = `import "./src/index.ts";
import { cachedExample } from "./src/cache-example.ts";

process.exit = (code) => {
  process.exitCode = code;
  process.disconnect();
};

process.on("message", async ({ namespace, value, ttlSeconds }) => {
  const result = await cachedExample(
    { namespace, key: "same-key", ttlSeconds },
    async () => value,
  );

  process.send(result);
});
`;

async function withCacheServer(
	workspace: ScenarioProject,
	url: string,
	exercise: (
		read: (namespace: string, value: string, ttl?: number) => Promise<unknown>,
	) => Promise<void>,
) {
	const port = await reservePort();
	const cwd = join(workspace.projectRoot, "apps/server");
	await writeFile(join(cwd, "probe.mjs"), probe);

	const server = fork("probe.mjs", {
		cwd,
		execArgv: ["--import", "tsx"],
		silent: true,
		env: {
			...process.env,
			CI: undefined,
			NODE_ENV: "production",
			PORT: String(port),
			REDIS_URL: url,
			WEB_URL: "https://web.example.com",
		},
	});

	let output = "";
	const capture = (chunk: Buffer) => {
		output += chunk.toString();
	};

	server.stdout?.on("data", capture);
	server.stderr?.on("data", capture);
	const exited = once(server, "exit");
	const origin = `http://127.0.0.1:${port}`;
	const home = async () => (await fetch(origin)).json();

	try {
		await expect.poll(home, { timeout: 10_000 }).toEqual({ ok: true });
		expect((await fetch(`${origin}/cache`)).status).toBe(404);

		await exercise(async (namespace, value, ttlSeconds = 60) => {
			const reply = once(server, "message", {
				signal: AbortSignal.timeout(2000),
			});
			server.send({ namespace, value, ttlSeconds });
			const [result] = await reply;
			return result;
		});

		expect(await home()).toEqual({ ok: true });
		server.kill("SIGTERM");
		await expect.poll(() => server.exitCode, { timeout: 5000 }).toBe(0);
	} finally {
		if (server.exitCode === null) server.kill("SIGKILL");
		await exited;
		expect(output).not.toContain(new URL(url).password);
	}
}

describe.runIf(process.env.FORGE_DOCKER === "1")("Redis Cache", () => {
	it("isolates namespaces, expires keys, drains on SIGTERM and falls back offline", async () => {
		await withScenarioWorkspace("redis-live", async (workspace) => {
			const root = workspace.projectRoot;
			await createProject(workspace, {
				...dockerBase,
				addons: ["redis-cache"],
			});
			await expectRun(workspace, "pnpm", ["install"]);
			await expectRun(workspace, "pnpm", ["typecheck"]);

			const password = randomUUID();
			const name = `forge-redis-${randomUUID()}`;
			const docker = async (...args: string[]) =>
				(await expectRun(workspace, "docker", args)).stdout.trim();
			await docker(
				"run",
				"-d",
				"--name",
				name,
				"-p",
				"127.0.0.1::6379",
				"redis:8-alpine@sha256:7c001f908c1ff6b7cb87fabf75dce17abea4de0f4a4a1e26d94a43a7c2a4ddb2",
				"redis-server",
				"--requirepass",
				password,
			);

			try {
				const redis = (...args: string[]) =>
					docker(
						"exec",
						"-e",
						`REDISCLI_AUTH=${password}`,
						name,
						"redis-cli",
						...args,
					);
				await expect.poll(() => redis("PING")).toBe("PONG");
				const url = `redis://default:${password}@${await docker("port", name, "6379/tcp")}`;

				await withCacheServer(workspace, url, async (read) => {
					expect(await read("demo-a", "first", 1)).toBe("first");
					expect(await read("demo-a", "second")).toBe("first");
					expect(await read("demo-b", "other")).toBe("other");
					await expect
						.poll(() => read("demo-a", "expired"), { timeout: 5000 })
						.toBe("expired");
					expect(await read("demo-b", "wrong")).toBe("other");
					expect((await redis("CLIENT", "LIST")).split("\n")).toHaveLength(2);
				});

				await withCacheServer(workspace, url, async (read) => {
					expect(await read("demo-b", "wrong")).toBe("other");
					await docker("pause", name);
					try {
						expect(await read("demo-b", "stalled")).toBe("stalled");
					} finally {
						await docker("unpause", name);
					}

					await expect
						.poll(() => read("demo-b", "wrong"), { timeout: 5000 })
						.toBe("other");
					await docker("stop", name);
					expect(await read("demo-b", "offline")).toBe("offline");
				});

				await withCacheServer(workspace, url, async (read) => {
					expect(await read("demo-a", "cold")).toBe("cold");
				});

				await docker("start", name);
				await expect.poll(() => redis("PING")).toBe("PONG");
				await redis("SET", "user-owned", "keep");
				await removeAddon(root, "redis-cache", { env: { REDIS_URL: url } });
				expect(await redis("GET", "user-owned")).toBe("keep");
			} finally {
				await runCommand("docker", ["rm", "-fv", name], { cwd: root });
			}
		});
	}, 180_000);
});
