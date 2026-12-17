import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
	access,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function listen(server: Server) {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	assert(address && typeof address !== "string");

	return `http://127.0.0.1:${address.port}`;
}

export async function verifyExamples(
	version: string,
	create: string,
	check: string,
	verifyStacks: (
		version: string,
		root: string,
		env: NodeJS.ProcessEnv,
	) => Promise<void>,
	release?: Buffer,
) {
	const cwd = await mkdtemp(join(tmpdir(), "forge-docs-"));
	try {
		const pnpm = process.env.npm_execpath ?? "pnpm";
		const file = join(cwd, "forge.tgz");
		if (release) await writeFile(file, release);
		else
			await run(pnpm, ["pack", "--out", file], {
				cwd: resolve("../../packages/cli"),
			});

		const { stdout } = await run("tar", ["-tzf", file]);
		assert.doesNotMatch(stdout, /apps\/docs\//);
		assert.match(stdout, /^package\/dist\/index\.mjs$/m);

		const name = "@ryuugg/forge";
		const manifest = await run("tar", ["-xOzf", file, "package/package.json"]);
		const metadata = JSON.parse(manifest.stdout);
		assert.equal(metadata.name, name);
		assert.equal(metadata.version, version);

		const bytes = await readFile(file);
		const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
		let downloaded = false;
		await using registry = createServer((request, response) => {
			if (request.url === "/forge.tgz") {
				downloaded = true;
				response.end(bytes);
			} else if (decodeURIComponent(request.url ?? "") === `/${name}`) {
				response.setHeader("Content-Type", "application/json");
				response.end(
					JSON.stringify({
						name,
						"dist-tags": { latest: version },
						time: { [version]: "2020-01-01T00:00:00.000Z" },
						versions: {
							[version]: {
								...metadata,
								dist: { integrity, tarball: `${url}/forge.tgz` },
							},
						},
					}),
				);
			} else response.writeHead(404).end();
		});

		const url = await listen(registry);

		const bin = join(cwd, "bin");
		if (process.env.npm_execpath) {
			await mkdir(bin);
			await symlink(pnpm, join(bin, "pnpm"));
		}

		const env = {
			...process.env,
			COREPACK_ENABLE_NETWORK: "0",
			NODE_COMPILE_CACHE: join(cwd, "node-compile"),
			PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
			HOME: cwd,
			XDG_CACHE_HOME: cwd,
			XDG_CONFIG_HOME: cwd,
			XDG_DATA_HOME: cwd,
			pnpm_config_pm_on_fail: "ignore",
			npm_config_registry: url,
			npm_config_store_dir: join(cwd, "store"),
			pnpm_config_registry: url,
			pnpm_config_cache_dir: join(cwd, "cache"),
			pnpm_config_store_dir: join(cwd, "store"),
		};

		await writeFile(
			join(cwd, ".npmrc"),
			`registry=${url}/\n@ryuugg:registry=${url}/\n`,
		);

		const prefix = `pnpm dlx ${name}@${version}`;
		assert.equal(
			create,
			`${prefix} create --name demo --yes --no-install --no-git`,
		);

		assert.equal(check, `${prefix} update --check`);

		await run("pnpm", create.split(" ").slice(1), { cwd, env, timeout: 30000 });
		assert(downloaded, "pnpm dlx must fetch the local tarball");

		const project = join(cwd, "demo");
		const generated = JSON.parse(
			await readFile(join(project, ".forge/manifest.json"), "utf8"),
		);

		assert.equal(generated.cliVersion, version);
		assert.equal(generated.config.name, "demo");

		for (const path of [
			"apps/web/package.json",
			".forge/lock.json",
			"packages/auth/package.json",
			"packages/db/package.json",
			"packages/ui/package.json",
		])
			await access(join(project, path));

		await run("pnpm", check.split(" ").slice(1), {
			cwd: project,
			env,
			timeout: 30000,
		});

		await run("tar", ["-xzf", file], { cwd });
		await verifyStacks(version, cwd, env);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
}
