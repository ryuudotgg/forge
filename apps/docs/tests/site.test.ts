import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cp,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { siteDigest } from "../src/publish.ts";
import { listen } from "../src/registry.ts";
import { staticServer } from "../src/server.ts";
import { verifyPublic } from "../src/verify-public.ts";
import { verifySite } from "../src/verify-site.ts";

test("preview rejects release options before reading the archive", () => {
	const release = ["--release", "missing.tgz"];
	const integrity = ["--integrity", "unused"];
	for (const options of [release, integrity, [...release, ...integrity]])
		assert.throws(
			() =>
				execFileSync(process.execPath, ["src/build.ts", "--dev", ...options], {
					stdio: "pipe",
				}),
			/Conflicting Build Options/,
		);
});

test("preview routes and keyboard search match the workspace CLI", async () => {
	await verifySite("dist", "../../packages/cli/dist/index.mjs", true);
});

test("release checks the packed CLI, builder, recipes and examples before replacing dist", async (t) => {
	const cache = resolve("../../.cache");
	await mkdir(cache, { recursive: true });
	const cwd = await mkdtemp(join(cache, "forge-release-site-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	await symlink(resolve("node_modules"), join(cwd, "node_modules"));

	for (const path of [
		"app",
		"components",
		"content",
		"lib",
		"src",
		"tests",
		"package.json",
		"tsconfig.json",
		"next.config.ts",
		"postcss.config.mjs",
	])
		await cp(path, join(cwd, path), { recursive: true });

	const archive = join(cwd, "forge.tgz");
	execFileSync(process.env.npm_execpath ?? "pnpm", ["pack", "--out", archive], {
		cwd: resolve("../../packages/cli"),
	});

	execFileSync("tar", ["-xzf", archive], { cwd });
	const bin = join(cwd, "package/dist/index.mjs");
	const output = join(cwd, "dist");
	const integrity = async () =>
		"sha512-" +
		createHash("sha512")
			.update(await readFile(archive))
			.digest("base64");

	function build(digest: string) {
		execFileSync(
			process.execPath,
			["src/build.ts", "--release", archive, "--integrity", digest],
			{ cwd, stdio: "pipe" },
		);
	}

	const digest = await integrity();
	const lock = join(cwd, ".cache/export.lock");
	await mkdir(lock, { recursive: true });
	assert.throws(() => build(digest), /Docs Export Busy/);
	await rm(lock, { recursive: true });

	build(digest);
	const version = await verifySite(output, bin);

	await using server = staticServer(output);
	await verifyPublic(await listen(server), version, bin, output);
	const published = await siteDigest(output, version);

	const code = await readFile(bin, "utf8");
	const launcher = '#!/bin/sh\n\':\' //; exec node -- "$0" "$@"\n';
	assert(code.startsWith(launcher));

	await writeFile(
		bin,
		`${launcher}if (process.argv[2] === "create") process.exit(1);\n${code.slice(launcher.length)}`,
	);

	execFileSync("tar", ["-czf", archive, "package"], {
		cwd,
		env: { ...process.env, COPYFILE_DISABLE: "1" },
	});

	assert.throws(() => build(digest), /Release Integrity Mismatch/);
	const broken = await integrity();
	assert.throws(
		() => build(broken),
		/Command failed: pnpm dlx .* create --name demo/,
	);

	assert.equal(await siteDigest(output, version), published);
	assert.equal(await siteDigest(join(cwd, "out"), version), published);
});
