import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { Schema } from "effect";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";
import { forgeUpdateWorkflow } from "../src/tooling/templates";

const run = Schema.Struct({ run: Schema.String });
const { jobs } = Schema.decodeUnknownSync(
	Schema.Struct({
		jobs: Schema.Struct({
			preview: Schema.Struct({
				steps: Schema.Tuple([
					Schema.Unknown,
					Schema.Unknown,
					run,
					run,
					Schema.Unknown,
				]),
			}),
		}),
	}),
)(parse(forgeUpdateWorkflow()));

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

const cli = `#!/usr/bin/env node
const fs = require("node:fs")
const args = process.argv.slice(2)
const check = args.includes("--check")
const dry = args.includes("--dry-run")
const { CASE: mode, TARGET: path, CONTENT: content, RUNNER_TEMP: root } = process.env
fs.appendFileSync(root + "/calls", args.join(" ") + "\\n")
console.error("sensitive-value")

const result = {
  forgeResultVersion: 1, command: "update", status: check || dry ? "preview" : "done",
  written: [path], removed: [], moved: [], conflicts: [], refusals: [], next: null, message: null
}
if (mode === "bad status") result.status = "done"
if (mode === "dry write" && dry) fs.writeFileSync("file", "updated too early")
if (mode === "move") {
  result.written = []
  result.moved.push({from: "old", to: "new"})
  result.removed.push("new/gone")
  if (!check && !dry) {
    fs.renameSync("old", "new")
    fs.unlinkSync("new/gone")
  }
} else if (mode === "refused") {
  result.status = "refused"
  result.written = []
  result.conflicts.push({path, key: "dependency", user: "sensitive-value"})
  result.refusals.push({path: "other", reason: "sensitive-value"})
} else if (mode === "older") {
  result.status = "error"
} else if (fs.existsSync(path) && fs.readFileSync(path, "utf8") === content) {
  result.written = []
} else if (!check) {
  if (path !== ".env") result.written.push(".env")
  if (dry && mode === "dry mismatch") result.written.push("other")
  if (!dry) {
    fs.writeFileSync(".env", "sensitive-value")
    if (mode === "link") fs.symlinkSync("../outside", path)
    else fs.writeFileSync(path, content)
    if (mode === "missing write") fs.unlinkSync(path)
    if (mode === "unexpected") fs.writeFileSync("other", "secret")
    if (mode === "apply mismatch") result.written.push("other")
    if (mode === "state") fs.writeFileSync(".forge/lock.json", '{"artifacts":{}}')
  }
}

console.log(JSON.stringify(result))
process.exitCode = mode === "older" ? 1 : check && (mode === "refused" || result.moved.length || result.written.length) ? 2 : 0
`;

const manager = `#!/bin/sh
set -eu
if [ "$1" = --version ]; then echo 10.1.0; exit; fi
if [ "$CASE" = "install write" ]; then echo leaked > unexpected; fi
echo "$@" >> "$RUNNER_TEMP/installs"
case "$*" in
  *--ignore-scripts*) ;;
  *) exit 1 ;;
esac
case "$*" in
  *--lockfile-only*) echo refreshed >> pnpm-lock.yaml ;;
  *) test "$CASE" != failed && test ! -e .env ;;
esac
`;

const npm = `#!/bin/sh
set -eu
modules="$3/node_modules"
mkdir -p "$modules/.bin"
case "$*" in
  *--ignore-scripts*) ;;
  *) exit 1 ;;
esac
case "$*" in
  *"@ryuugg/forge@1.2.3")
    mkdir -p "$modules/@ryuugg/forge"
    echo '{"version":"1.2.3"}' > "$modules/@ryuugg/forge/package.json"
    ln -s "$RUNNER_TEMP/cli" "$modules/.bin/forge" ;;
  *"pnpm@10.1.0") ln -s "$RUNNER_TEMP/manager" "$modules/.bin/pnpm" ;;
  *"yaml@"*) ln -s "$YAML" "$modules/yaml" ;;
  *) exit 1 ;;
esac
`;

const manifest = {
	packageManager: "pnpm@10.1.0",
	dependencies: { kept: "3.0.0" },
};

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "forge-producer-"));
	roots.push(root);
	const cwd = join(root, "project");
	const preview = join(root, "forge-preview");
	const verified = join(root, "forge-verified");
	mkdirSync(join(cwd, ".forge"), { recursive: true });

	function git(...args: string[]) {
		return execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
	}

	function commit() {
		git("add", ".");
		git(
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.org",
			"-c",
			"core.hooksPath=/dev/null",
			"-c",
			"commit.gpgsign=false",
			"commit",
			"-qm",
			"fixture",
		);
	}

	git("init", "-q");
	writeFileSync(join(cwd, "package.json"), JSON.stringify(manifest));
	writeFileSync(join(cwd, "pnpm-lock.yaml"), "kept: 3.0.0\n");
	writeFileSync(
		join(cwd, "pnpm-workspace.yaml"),
		"packages: [apps/*]\ncatalog: { lib: 1.0.0 }\n",
	);
	writeFileSync(join(cwd, ".gitignore"), ".env\n");
	writeFileSync(join(cwd, ".forge/manifest.json"), '{"cliVersion":"1.0.0"}');
	writeFileSync(join(cwd, ".forge/lock.json"), "{}");
	commit();

	for (const [name, source] of Object.entries({ cli, manager, npm }))
		writeFileSync(join(root, name), source, { mode: 0o755 });

	async function produce(mode: string, target = "file", content = "new") {
		rmSync(preview, { recursive: true, force: true });
		rmSync(verified, { recursive: true, force: true });
		let reads = 0;
		const server = createServer((request, response) => {
			if (request.url !== "/@ryuugg%2fforge/latest")
				return response.writeHead(404).end();

			const version =
				mode === "unstable"
					? "1.2.3-beta.1"
					: ++reads === 1
						? "1.2.3"
						: "1.2.4";
			response.end(JSON.stringify({ name: "@ryuugg/forge", version }));
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		onTestFinished(() => {
			server.close();
		});
		const address = server.address();
		if (!address || typeof address === "string")
			throw new Error("Missing Registry Address");

		const env = {
			PATH: `${root}:${process.env.PATH}`,
			YAML: dirname(
				createRequire(import.meta.url).resolve("yaml/package.json"),
			),
			GITHUB_SHA: git("rev-parse", "HEAD"),
			GITHUB_REF: "refs/heads/main",
			DEFAULT_BRANCH: "main",
			GITHUB_EVENT_NAME: "schedule",
			RUNNER_TEMP: root,
			CASE: mode,
			TARGET: target,
			CONTENT: content,
			npm_config_registry: `http://127.0.0.1:${address.port}/`,
			npm_config_cache: join(root, "cache"),
			npm_config_fetch_retries: "0",
		};

		const { stdout, stderr } = await promisify(execFile)(
			"bash",
			["-eo", "pipefail", "-c", jobs.preview.steps[2].run],
			{ cwd, env },
		);
		expect(stdout + stderr).toBe("");
		expect(reads).toBe(1);

		await promisify(execFile)(
			process.execPath,
			["-e", jobs.preview.steps[3].run],
			{ cwd, env },
		);
		return JSON.parse(readFileSync(join(verified, "result.json"), "utf8"));
	}

	return { root, cwd, preview, verified, git, commit, produce };
}

describe("Forge update preparation", { timeout: 30000 }, () => {
	it("pins the first registry lookup and leaves the lock intact on a source edit", async () => {
		const f = fixture();
		const result = await f.produce("registry");
		expect(result).toMatchObject({
			version: 1,
			baseSha: f.git("rev-parse", "HEAD"),
			status: "changed",
			paths: ["file"],
		});
		expect(readFileSync(join(f.root, "calls"), "utf8")).toBe(
			"update --check --json\nupdate --dry-run --json\nupdate --json\n",
		);
		expect(readFileSync(join(f.root, "installs"), "utf8")).toBe(
			"install --frozen-lockfile --ignore-scripts\n",
		);
		const patch = readFileSync(join(f.verified, "patch.diff"));
		expect(result.patchSha256).toBe(
			createHash("sha256").update(patch).digest("hex"),
		);
		expect(patch.toString()).not.toContain("sensitive-value");
		expect(readFileSync(join(f.cwd, "pnpm-lock.yaml"), "utf8")).toBe(
			"kept: 3.0.0\n",
		);

		rmSync(join(f.cwd, ".env"));
		f.commit();
		expect(await f.produce("again")).toMatchObject({ status: "clean" });
		expect(
			readFileSync(join(f.root, "calls"), "utf8").split("\n").slice(3),
		).toEqual(["update --check --json", ""]);
	});

	it("omits a removed file at its new location after a directory move", async () => {
		const f = fixture();
		mkdirSync(join(f.cwd, "old"));
		for (const name of ["gone", "kept"])
			writeFileSync(join(f.cwd, "old", name), name);
		f.commit();

		expect(await f.produce("move")).toMatchObject({
			status: "changed",
			paths: ["new/kept", "old/gone", "old/kept"],
		});
	});

	it("publishes only refusal locations and never applies", async () => {
		const f = fixture();
		expect(await f.produce("refused")).toEqual({
			version: 1,
			baseSha: f.git("rev-parse", "HEAD"),
			status: "refused",
			items: [{ path: "file", key: "dependency" }, { path: "other" }],
		});
		expect(readFileSync(join(f.root, "calls"), "utf8")).toBe(
			"update --check --json\n",
		);
	});

	it.each([
		[".env", "local"],
		[".forge/manifest.json", '{"cliVersion":"1.2.3"}'],
	])("keeps %s churn quiet", async (path, content) => {
		expect(await fixture().produce("quiet", path, content)).toMatchObject({
			status: "clean",
		});
	});

	it.each([
		[
			"package.json",
			JSON.stringify({ ...manifest, scripts: { build: "tsc" } }),
			false,
		],
		[
			"package.json",
			JSON.stringify({ ...manifest, devDependencies: { lib: "1.0.0" } }),
			true,
		],
		[
			"package.json",
			JSON.stringify({
				...manifest,
				pnpm: { patchedDependencies: { lib: "patches/lib.patch" } },
			}),
			true,
		],
		[
			"package.json",
			JSON.stringify({ ...manifest, trustedDependencies: ["lib"] }),
			true,
		],
		[
			"package.json",
			JSON.stringify({ ...manifest, overrides: { lib: "1.0.0" } }),
			true,
		],
		[
			"pnpm-workspace.yaml",
			"packages:\n  - apps/*\ncatalog:\n  lib: 1.0.0\n",
			false,
		],
		[
			"pnpm-workspace.yaml",
			"packages: [packages/*]\ncatalog: { lib: 1.0.0 }\n",
			true,
		],
		[
			"pnpm-workspace.yaml",
			"packages: [apps/*]\ncatalog: { lib: 2.0.0 }\n",
			true,
		],
	] satisfies Array<[string, string, boolean]>)(
		"compares parsed %s inputs %s",
		async (path, content, refresh) => {
			const f = fixture();
			const paths = [".forge/lock.json", path];
			if (refresh) paths.push("pnpm-lock.yaml");

			expect(await f.produce("state", path, content)).toMatchObject({
				status: "changed",
				paths: paths.sort(),
			});
			expect(readFileSync(join(f.cwd, "pnpm-lock.yaml"), "utf8")).toBe(
				`kept: 3.0.0\n${refresh ? "refreshed\n" : ""}`,
			);
		},
	);

	it.each([
		"missing",
		"competing",
		"failed",
		"link",
		"escape",
		"older",
		"dry mismatch",
		"apply mismatch",
		"unexpected",
		"install write",
		"bad status",
		"missing write",
		"dry write",
		"unstable",
	])("emits no artifact for %s", async (mode) => {
		const f = fixture();
		if (mode === "missing") rmSync(join(f.cwd, "pnpm-lock.yaml"));
		if (mode === "competing") writeFileSync(join(f.cwd, "yarn.lock"), "");
		if (mode === "missing" || mode === "competing") f.commit();

		await expect(
			f.produce(mode, mode === "escape" ? "../outside" : "file"),
		).rejects.toThrow();
		expect(readdirSync(f.preview)).toEqual([]);
		expect(readdirSync(f.root)).not.toContain("outside");
	});
});
