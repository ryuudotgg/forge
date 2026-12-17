import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { listen } from "../src/registry.ts";
import { staticServer } from "../src/server.ts";
import { verifyPublic } from "../src/verify-public.ts";
import { verifySite } from "../src/verify-site.ts";

test("preview routes and keyboard search match the workspace CLI", async () => {
	await verifySite("dist", "../../packages/cli/dist/index.mjs", true);
});

test("release checks the packed CLI, builder, recipes and examples before replacing dist", async (t) => {
	const cwd = await mkdtemp(join(tmpdir(), "forge-release-site-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));

	for (const path of ["src", "tests"])
		await symlink(resolve(path), join(cwd, path));

	const archive = join(cwd, "forge.tgz");
	execFileSync(process.env.npm_execpath ?? "pnpm", ["pack", "--out", archive], {
		cwd: resolve("../../packages/cli"),
	});

	execFileSync("tar", ["-xzf", archive], { cwd });
	const bin = join(cwd, "package/dist/index.mjs");
	const output = join(cwd, "dist");
	const index = join(output, "index.html");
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
	build(digest);
	const version = await verifySite(output, bin);

	await using server = staticServer(output);
	await verifyPublic(await listen(server), version, bin, output);
	const published = await readFile(index);

	const code = await readFile(bin, "utf8");
	const launcher = "#!/usr/bin/env node\n";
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

	assert.deepEqual(await readFile(index), published);
});
