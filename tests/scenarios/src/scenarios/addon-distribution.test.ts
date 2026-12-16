import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import {
	createProject,
	pathExists,
	projectTree,
	readJson,
	readManifest,
	runCommand,
	type ScenarioProject,
	tryRunForge,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const fixture = join(import.meta.dirname, "../../fixtures/guide-addon");
const name = "@acme/guide";
const registry = "https://registry.npmjs.org";

const guide = "tooling/addons/acme/guide/guide.md";
const intro = "tooling/addons/acme/guide/intro.txt";
const faq = "tooling/addons/acme/guide/faq.md";
const source = (version: string) => ["add", "--from", `npm:${name}@${version}`];

function changedFiles(
	before: Record<string, string>,
	after: Record<string, string>,
) {
	const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
	return [...paths].filter((path) => before[path] !== after[path]).sort();
}

async function pack(directory: string, version: string) {
	const path = join(directory, "../guide.tgz");
	const packed = await runCommand("pnpm", ["pack", "--out", path], {
		cwd: directory,
		env: { npm_config_ignore_scripts: "true", npm_config_offline: "true" },
	});

	expect(packed.exitCode, packed.stderr).toBe(0);
	const raw = await readFile(join(directory, "forge-addon.json"));
	const sha256 = createHash("sha256").update(raw).digest("hex");
	const tarball = `${registry}/${name}/-/guide-${version}.tgz`;
	return { version, sha256, tarball, archive: await readFile(path) };
}

type Release = Awaited<ReturnType<typeof pack>>;

interface Registry {
	release: Release;
	requests: string[];
	metadata: Record<string, unknown>;
	redirect: boolean;
}

async function withRegistry(
	workspace: ScenarioProject,
	test: (
		run: { run: Awaited<ReturnType<typeof client>>; state: Registry },
		first: Release,
		directory: string,
	) => Promise<void>,
) {
	const directory = join(workspace.workspaceRoot, "example");
	await cp(fixture, directory, { recursive: true });
	const first = await pack(directory, "1.0.0");
	const state: Registry = {
		release: first,
		requests: [],
		metadata: {},
		redirect: false,
	};

	const server = createServer((req, res) => {
		const { version, archive, tarball } = state.release;
		state.requests.push(req.url ?? "");

		if (req.headers.authorization || req.headers.cookie) {
			res.writeHead(403).end();
			return;
		}

		if (state.redirect) {
			res.writeHead(302, { location: "/unexpected" }).end();
			return;
		}

		if (req.url === `/@acme%2fguide/${version}`) {
			const integrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
			res.end(
				JSON.stringify({
					name,
					version,
					dist: { integrity, tarball },
					...state.metadata,
				}),
			);
		} else if (`${registry}${req.url}` === tarball) {
			res.write(archive);
			res.end();
		} else res.writeHead(404).end();
	});

	server.listen(0, "127.0.0.1");
	await once(server, "listening");

	try {
		const address = server.address();
		if (!address || typeof address === "string")
			throw new Error("Registry Address Missing");

		const run = await client(workspace, address.port);
		await test({ run, state }, first, directory);
	} finally {
		server.close();
		await once(server, "close");
	}
}

async function client(
	{ projectRoot, workspaceRoot }: ScenarioProject,
	port: number,
) {
	await createProject(
		{ projectRoot, workspaceRoot },
		{ web: "nextjs", packageManager: "pnpm" },
	);

	const hook = join(workspaceRoot, "registry.cjs");
	const sentinel = join(workspaceRoot, ".script-ran");
	await writeFile(join(workspaceRoot, ".outside"), "untouched");
	await writeFile(
		join(projectRoot, "pnpm-lock.yaml"),
		"lockfileVersion: '9.0'\n",
	);

	await writeFile(
		hook,
		`
if (process.env.INTERRUPT_ADDON) {
	const fs = require("node:fs");
	const rename = fs.rename;
	fs.rename = (from, to, callback) => rename(from, to, (error) => {
		if (!error && to.endsWith("state.json")) process.exit(83);
		callback(error);
	});
	require("node:module").syncBuiltinESMExports();
}
const request = globalThis.fetch;
globalThis.fetch = (url, options) => {
	const target = new URL(url);
	if (target.origin !== "${registry}") {
		require("node:fs").writeFileSync(process.env.GUIDE_SENTINEL, target.href);
		throw new Error("Unexpected registry");
	}
	return request("http://127.0.0.1:${port}" + target.pathname + target.search, options);
};
`,
	);

	const run = async (
		args: string[],
		mode: "write" | "read" | "reject" | "interrupt" = "read",
	) => {
		const before = await projectTree(workspaceRoot);
		const result = await tryRunForge(projectRoot, [...args, "--json"], {
			workspaceRoot,
			env: {
				NODE_OPTIONS: `--require="${hook}"`,
				GUIDE_SENTINEL: sentinel,
				INTERRUPT_ADDON: mode === "interrupt" ? "1" : undefined,
				npm_config_registry: "https://invalid.example",
				npm_config_offline: "true",
			},
		});

		const after = await projectTree(workspaceRoot);
		expect(await pathExists(join(projectRoot, "node_modules", name))).toBe(
			false,
		);

		expect(await pathExists(sentinel)).toBe(false);

		if (mode === "interrupt") {
			expect(result.exitCode, result.stderr).toBe(83);
			return;
		}

		if (mode !== "write") expect(after, args.join(" ")).toEqual(before);
		else
			for (const [path, hash] of Object.entries(before))
				if (
					!path.startsWith("project/.forge/") &&
					!path.startsWith("project/tooling/addons/")
				)
					expect(after[path], path).toBe(hash);

		if (mode === "reject") expect(result.exitCode, args.join(" ")).not.toBe(0);
		else expect(result.exitCode, result.stdout + result.stderr).toBe(0);

		return JSON.parse(result.stdout);
	};

	return run;
}

it("imports a reviewed package and replaces only unedited outputs", async () => {
	await withScenarioWorkspace("npm-addon", async (workspace) => {
		await withRegistry(workspace, async ({ run, state }, first, directory) => {
			const root = workspace.projectRoot;

			const add = source(first.version);
			const install = [...add, "--sha256", first.sha256];
			const previous = {
				name,
				origin: "npm",
				version: first.version,
				sha256: first.sha256,
			};

			expect(await run([...add, "--dry-run"])).toMatchObject({
				status: "preview",
				addon: {
					...previous,
					outputs: [guide, intro],
					descriptor: await readFile(
						join(directory, "forge-addon.json"),
						"utf8",
					),
				},
			});

			await run(add, "reject");
			await run([...add, "--yes"], "reject");
			await run([...add, "--sha256", "0".repeat(64)], "reject");

			const beforeImport = await projectTree(workspace.workspaceRoot);
			expect(await run(install, "write")).toMatchObject({
				written: [guide, intro],
			});

			const afterImport = await projectTree(workspace.workspaceRoot);
			expect(
				changedFiles(beforeImport, afterImport).filter(
					(path) => afterImport[path] !== "directory",
				),
			).toEqual([
				`project/.forge/addons/${first.sha256}.json`,
				"project/.forge/manifest.json",
				`project/${guide}`,
				`project/${intro}`,
			]);

			expect(await run(install)).toMatchObject({ written: [] });
			expect((await readManifest(root)).imports).toEqual([previous]);

			const descriptor = join(directory, "forge-addon.json");
			await run(
				["add", "--from", descriptor, "--replace", "--sha256", first.sha256],
				"reject",
			);

			await writeFile(descriptor, `${await readFile(descriptor, "utf8")}\n`);
			state.release = await pack(directory, first.version);
			await run(
				[...add, "--replace", "--sha256", state.release.sha256],
				"reject",
			);

			const version = "1.1.0";
			const pkg = join(directory, "package.json");
			await writeJson(pkg, { ...(await readJson<object>(pkg)), version });
			await writeJson(join(directory, "forge-addon.json"), {
				schemaVersion: 1,
				name,
				version,
				files: { "guide.md": "Updated", "faq.md": "FAQ" },
			});

			const second = await pack(directory, version);
			state.release = second;

			const replacement = [...source(version), "--replace"];
			const confirm = [...replacement, "--sha256", second.sha256];
			const next = { ...previous, version, sha256: second.sha256 };
			await run([...source(version), "--sha256", second.sha256], "reject");
			expect(await run([...replacement, "--dry-run"])).toMatchObject({
				status: "preview",
				addon: { ...next, previous, added: [faq], edited: [guide] },
				written: [faq, guide],
				removed: [intro],
			});

			await run([...replacement, "--sha256", first.sha256], "reject");

			const path = join(root, guide);
			await writeFile(path, "mine");
			expect((await run(confirm, "reject")).message).toContain(guide);
			await writeFile(path, "Hello\n");

			const beforeUpgrade = await projectTree(workspace.workspaceRoot);
			await run(confirm, "interrupt");
			state.requests.length = 0;

			for (const file of ["manifest.json", "lock.json"]) {
				const live = join(root, ".forge", file);
				const original = await readFile(live, "utf8");
				await writeFile(live, `${original}\n`);
				expect((await run(confirm, "reject")).message).toContain(file);
				await writeFile(live, original);
			}

			expect(await run(confirm, "write")).toMatchObject({
				addon: next,
				written: [faq, guide],
				removed: [intro],
			});

			expect(state.requests).toEqual([]);
			expect(
				changedFiles(beforeUpgrade, await projectTree(workspace.workspaceRoot)),
			).toEqual(
				[
					`project/.forge/addons/${first.sha256}.json`,
					`project/.forge/addons/${second.sha256}.json`,
					"project/.forge/manifest.json",
					...[faq, guide, intro].map((path) => `project/${path}`),
				].sort(),
			);

			expect(await run(confirm)).toMatchObject({ written: [], removed: [] });

			expect(await readFile(path, "utf8")).toBe("Updated");
			expect(await readFile(join(root, faq), "utf8")).toBe("FAQ");
			expect(await pathExists(join(root, intro))).toBe(false);
			expect((await readManifest(root)).imports).toEqual([next]);

			state.release = first;
			await run([...install, "--replace"], "reject");
			state.requests.length = 0;
			await run(["update"], "write");
			expect((await run(["info", name])).entry).toMatchObject({
				...next,
				source: "npm",
			});

			expect((await run(["list"])).entries).toContainEqual(
				expect.objectContaining(next),
			);

			await run(["remove", name], "write");
			expect(state.requests).toEqual([]);
		});
	});
}, 240_000);

function changeEntry(first: Release, path: string, type: string) {
	const tar = gunzipSync(first.archive);
	const offset = tar.indexOf("package/README.md");
	expect(offset % 512).toBe(0);

	const header = tar.subarray(offset, offset + 512);
	header.fill(0, 0, 100);
	header.write(path);
	header.write(type, 156);
	header.fill(32, 148, 156);

	const sum = header.reduce((total, byte) => total + byte, 0);
	header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);

	return { ...first, archive: gzipSync(tar) };
}

it("refuses unpinned, untrusted and oversized releases before writing", async () => {
	await withScenarioWorkspace("npm-refusals", async (workspace) => {
		await withRegistry(workspace, async ({ run, state }, first, directory) => {
			for (const pin of [
				"@acme/guide",
				"guide@1.0.0",
				"@acme/guide@latest",
				"@acme/guide@^1.0.0",
				"https://example.org/guide@1.0.0",
			])
				await run(["add", "--from", `npm:${pin}`, "--dry-run"], "reject");

			expect(state.requests).toEqual([]);

			const add = source(first.version);
			const refuse = () => run([...add, "--dry-run"], "reject");

			expect(
				(await run([...source("3.0.0"), "--dry-run"], "reject")).message,
			).toContain("404");

			state.requests.length = 0;

			state.redirect = true;
			await refuse();
			expect(state.requests).toHaveLength(1);
			state.redirect = false;

			for (const metadata of [
				{ name: "@other/guide" },
				{ version: "1.0.1" },
				{
					dist: {
						tarball: "https://example.org/guide.tgz",
						integrity: `sha512-${createHash("sha512").update(first.archive).digest("base64")}`,
					},
				},
				{ dist: { tarball: first.tarball } },
			]) {
				state.metadata = metadata;
				const before = state.requests.length;
				await refuse();
				expect(state.requests).toHaveLength(before + 1);
			}

			state.metadata = {
				dist: { tarball: first.tarball, integrity: "sha512-invalid" },
			};

			expect((await refuse()).message).toContain("integrity");
			state.metadata = {};

			for (const { path, type } of [
				{ path: "package/../outside", type: "0" },
				{ path: "package/forge-addon.json", type: "0" },
				{ path: "package/link", type: "2" },
				{ path: "package/extended", type: "x" },
			]) {
				state.release = changeEntry(first, path, type);
				expect((await refuse()).message).toContain("archive");
			}

			state.release = {
				...first,
				archive: gzipSync(Buffer.alloc(16 * 1024 * 1024 + 1)),
			};

			expect((await refuse()).message).toContain("16 MiB");
			state.release = { ...first, archive: Buffer.alloc(5 * 1024 * 1024 + 1) };
			expect((await refuse()).message).toContain("5 MiB");

			const path = join(directory, "forge-addon.json");
			const descriptor = await readJson<object>(path);
			await writeFile(path, JSON.stringify(descriptor).padEnd(256 * 1024 + 1));
			state.release = await pack(directory, first.version);
			expect((await refuse()).message).toContain("256 KiB");

			await writeJson(path, { ...descriptor, name: "@other/guide" });
			state.release = await pack(directory, first.version);
			expect((await refuse()).message).toContain("doesn't match");

			await writeJson(path, descriptor);
			const pkg = join(directory, "package.json");
			await writeJson(pkg, {
				...(await readJson<object>(pkg)),
				version: "2.0.0",
			});

			state.release = await pack(directory, first.version);
			expect((await refuse()).message).toContain("doesn't match");
		});
	});
}, 240_000);
