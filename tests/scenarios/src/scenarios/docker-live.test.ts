import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { flyProjects, railwayProjects } from "../docker-configs";
import { parseFlyConfig } from "../fly-config";
import {
	createProject,
	expectRun,
	readJson,
	runCommand,
	type ScenarioProject,
	withScenarioWorkspace,
} from "../utils/harness";

const imageManifest = Schema.Array(
	Schema.Struct({ Layers: Schema.Array(Schema.String) }),
);

const railwayConfig = Schema.Struct({
	build: Schema.Struct({
		builder: Schema.Literal("DOCKERFILE"),
		dockerfilePath: Schema.String,
	}),
	deploy: Schema.Struct({
		healthcheckPath: Schema.String,
		drainingSeconds: Schema.Number,
	}),
});

async function deployment(root: string, addons: string[]) {
	if (addons.includes("fly-api")) {
		const { config } = parseFlyConfig(
			await readFile(join(root, "fly.toml"), "utf8"),
		);
		return {
			dockerfilePath: config.build.dockerfile,
			port: config.http_service.internal_port,
			serverPort: config.env.PORT,
			healthcheckPath: config.http_service.checks[0].path,
			drainingSeconds: 5,
		};
	}

	const { build, deploy } = Schema.decodeUnknownSync(railwayConfig)(
		await readJson<unknown>(join(root, "railway.json")),
	);

	const port = 8137;
	return {
		...deploy,
		dockerfilePath: build.dockerfilePath,
		port,
		serverPort: String(port),
	};
}

const webUrl = "https://web.example.com";

async function seedLocalFiles(root: string) {
	const sentinel = randomUUID();
	for (const path of [
		".env",
		".npmrc",
		".pnpm-store/cache",
		"apps/server/.env.local",
		"apps/server/node_modules/.cache/file",
		"apps/web/dist/index.html",
	]) {
		const file = join(root, path);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(
			file,
			path === ".npmrc"
				? `//registry.npmjs.org/:_authToken=${sentinel}\n`
				: sentinel,
		);
	}

	return sentinel;
}

async function inspectLayers(
	workspace: ScenarioProject,
	images: string[],
	sentinel: string,
) {
	const dir = join(workspace.workspaceRoot, "image");
	await mkdir(dir);
	const archive = join(dir, "image.tar");
	await expectRun(workspace, "docker", [
		"image",
		"save",
		"-o",
		archive,
		...images,
	]);

	await expectRun(workspace, "tar", ["-xf", archive, "-C", dir]);

	const manifest = Schema.decodeUnknownSync(imageManifest)(
		await readJson<unknown>(join(dir, "manifest.json")),
	);

	expect(manifest).toHaveLength(images.length);
	const layers = new Set(manifest.flatMap((entry) => entry.Layers));
	expect(layers.size).toBeGreaterThan(0);

	for (const layer of layers) {
		const data = await readFile(join(dir, layer));
		const content =
			data.readUInt16LE(0) === 0x8b1f
				? gunzipSync(data)
				: data.readUInt32LE(0) === 0xfd2fb528
					? zstdDecompressSync(data)
					: data;

		expect(content.includes(sentinel), layer).toBe(false);
	}
}

async function runApi(
	workspace: ScenarioProject,
	image: string,
	auth: boolean,
	deploy: Awaited<ReturnType<typeof deployment>>,
) {
	const { port } = deploy;
	const network = `${image}-net`;
	const database = `${image}-db`;
	const api = `${image}-api`;
	const invalid = `${image}-invalid`;
	const docker = async (...args: string[]) =>
		(await expectRun(workspace, "docker", args)).stdout.trim();

	await docker("network", "create", network);

	try {
		const args = ["--network", network, "-e", `PORT=${deploy.serverPort}`];
		if (auth) {
			const password = randomUUID();
			await docker(
				"run",
				"-d",
				"--network",
				network,
				"--name",
				database,
				"--network-alias",
				"db",
				"-e",
				`POSTGRES_PASSWORD=${password}`,
				"postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7",
			);

			await expect
				.poll(
					() =>
						docker(
							"exec",
							database,
							"pg_isready",
							"-h",
							"127.0.0.1",
							"-U",
							"postgres",
						),
					{ timeout: 60_000 },
				)
				.toContain("accepting connections");

			const url = `postgresql://postgres:${password}@db:5432/postgres`;
			args.push(
				"-e",
				`DATABASE_URL=${url}`,
				"-e",
				`DATABASE_DIRECT_URL=${url}`,
				"-e",
				`AUTH_SECRET=${randomUUID()}`,
				"-e",
				"APP_ORIGIN=https://api.example.com",
			);
		}

		await docker(
			"run",
			"-d",
			"--name",
			invalid,
			...args,
			"-e",
			"CI=true",
			"-e",
			"npm_lifecycle_event=check",
			image,
		);

		await expect
			.poll(() => docker("inspect", "-f", "{{.State.Status}}", invalid), {
				timeout: 15_000,
			})
			.toBe("exited");

		expect(await docker("wait", invalid)).not.toBe("0");
		const logs = await runCommand("docker", ["logs", invalid], {
			cwd: workspace.projectRoot,
		});

		expect(logs.stdout + logs.stderr).toContain("WEB_URL");

		await docker(
			"run",
			"-d",
			"--name",
			api,
			...args,
			"-e",
			`WEB_URL=${webUrl}`,
			"-p",
			`127.0.0.1::${port}`,
			image,
		);

		const address = await docker("port", api, `${port}/tcp`);
		await expect
			.poll(
				async () => {
					const response = await fetch(
						`http://${address}${deploy.healthcheckPath}`,
						{
							signal: AbortSignal.timeout(2000),
						},
					);

					return [response.status, await response.text()];
				},
				{ timeout: 30_000 },
			)
			.toEqual([200, '{"ok":true}']);

		expect(await docker("exec", api, "id", "-u")).not.toBe("0");
		await docker(
			"exec",
			api,
			"sh",
			"-ec",
			'test "$NODE_ENV" = production && test ! -e apps/web && test ! -e apps/server/src && test -d apps/server/node_modules/hono && test -z "$(find . -xtype l -o -name tsdown -o -name typescript -o -name vite)"',
		);

		await docker("stop", "-t", String(deploy.drainingSeconds), api);
		expect(await docker("wait", api)).toBe("0");
	} finally {
		await runCommand("docker", ["rm", "-fv", api, invalid, database], {
			cwd: workspace.projectRoot,
		});

		await runCommand("docker", ["network", "rm", network], {
			cwd: workspace.projectRoot,
		});
	}
}

describe.runIf(process.env.FORGE_DOCKER === "1")(
	"Docker API on Fly.io and Railway",
	() => {
		it.each([...railwayProjects, ...flyProjects])(
			"runs the $authentication image with $addons",
			async (config) => {
				await withScenarioWorkspace("docker-live", async (workspace) => {
					await createProject(workspace, config);
					const deploy = await deployment(workspace.projectRoot, config.addons);
					const { dockerfilePath } = deploy;

					await expectRun(workspace, "pnpm", [
						"install",
						"--lockfile-only",
						"--ignore-scripts",
					]);

					const sentinel = await seedLocalFiles(workspace.projectRoot);

					if (config.authentication === "none")
						await writeFile(
							join(workspace.projectRoot, ".nvmrc"),
							`${process.versions.node} # production\n`,
						);

					const image = `forge-api-test-${randomUUID()}`;
					await expectRun(workspace, "docker", [
						"build",
						"-f",
						dockerfilePath,
						"-t",
						image,
						".",
					]);

					const context = `${image}-workspace`;
					try {
						await expectRun(workspace, "docker", [
							"build",
							"--target",
							"workspace",
							"-f",
							dockerfilePath,
							"-t",
							context,
							".",
						]);

						await inspectLayers(workspace, [image, context], sentinel);

						if (config.authentication === "none") {
							await rm(
								join(workspace.projectRoot, "Dockerfile.api.dockerignore"),
							);

							const build = await runCommand(
								"docker",
								["build", "-f", dockerfilePath, "."],
								{ cwd: workspace.projectRoot },
							);

							expect(build.exitCode).not.toBe(0);
							expect(build.stdout + build.stderr).toContain(
								"Dockerfile.api.dockerignore",
							);
						}

						await runApi(
							workspace,
							image,
							config.authentication === "better-auth",
							deploy,
						);
					} finally {
						await runCommand("docker", ["image", "rm", image, context], {
							cwd: workspace.projectRoot,
						});
					}
				});
			},
			600_000,
		);
	},
);
