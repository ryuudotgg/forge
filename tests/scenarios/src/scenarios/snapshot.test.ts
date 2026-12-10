import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	classifyFailure,
	type FailureKind,
	resolvedVersions,
	type VersionChange,
	versionChanges,
} from "../utils/drift";
import {
	caseKeyOf,
	classifyCall,
	lockfileOfSnapshotPath,
	type PackageManagerCall,
	type PackageManagerId,
	snapshotPathOf,
	untrustedResolutions,
} from "../utils/install-snapshot";
import { rerunArguments } from "../utils/smoke-results";

const calls: ReadonlyArray<
	readonly [PackageManagerId, ReadonlyArray<string>, PackageManagerCall]
> = [
	["pnpm", ["install"], { kind: "install", flags: [] }],
	["pnpm", ["install", "--no-frozen-lockfile"], { kind: "install", flags: [] }],
	[
		"pnpm",
		["i", "--reporter=silent"],
		{ kind: "install", flags: ["--reporter=silent"] },
	],
	["pnpm", ["install", "--prod", "--frozen-lockfile"], { kind: "other" }],
	["pnpm", ["add", "-D", "-w", "left-pad"], { kind: "mutate" }],
	["pnpm", ["run", "build"], { kind: "other" }],
	["pnpm", [], { kind: "other" }],
	["npm", ["install"], { kind: "install", flags: [] }],
	["npm", ["install", "-D", "left-pad"], { kind: "mutate" }],
	["npm", ["run", "typecheck"], { kind: "other" }],
	["yarn", [], { kind: "install", flags: [] }],
	["yarn", ["install", "--no-immutable"], { kind: "install", flags: [] }],
	["yarn", ["--version"], { kind: "other" }],
	["yarn", ["add", "-D", "left-pad"], { kind: "mutate" }],
	["bun", ["install"], { kind: "install", flags: [] }],
	["bun", ["x", "tsc"], { kind: "other" }],
];

describe("install snapshot shim", () => {
	it.each(calls)("reads %s %j as %j", (pm, args, call) => {
		expect(classifyCall(pm, args)).toEqual(call);
	});

	it("keys a case by its file and its name below the top describe", () => {
		expect(
			caseKeyOf(
				"/repo/tests/scenarios/src/scenarios/install-database.smoke.test.ts",
				"install smoke > starts a built express server on Prisma with SQLite (turso)",
			),
		).toBe(
			"install-database/starts-a-built-express-server-on-prisma-with-sqlite-turso",
		);
	});

	it("names the first install by case and later ones by ordinal", () => {
		expect(snapshotPathOf("install-tooling/switches", 1, "pnpm")).toBe(
			"install-tooling/switches.pnpm-lock.yaml",
		);

		expect(snapshotPathOf("multi-pm/bun", 2, "bun")).toBe(
			"multi-pm/bun.2.bun.lock",
		);
	});
});

const pnpmLockfile = `lockfileVersion: '9.0'

packages:

  '@pnpm/exe@12.23.0':
    resolution: {integrity: sha512-a}

---
lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      turbo:
        specifier: 'catalog:'
        version: 2.9.18

packages:

  '@types/react@19.3.3':
    resolution: {integrity: sha512-b}

  hono@4.13.14:
    resolution: {integrity: sha512-c}

  hono@4.12.0:
    resolution: {integrity: sha512-d}

snapshots:

  '@hono/node-server@2.1.5(hono@4.13.14)':
    dependencies:
      hono: 4.13.14
`;

const npmLockfile = `{
  "name": "acme",
  "lockfileVersion": 3,
  "packages": {
    "": { "name": "acme" },
    "apps/web": { "name": "@acme/web", "version": "0.0.0" },
    "node_modules/@acme/web": { "resolved": "apps/web", "link": true },
    "node_modules/hono": {
      "version": "4.13.14",
      "resolved": "https://registry.npmjs.org/hono/-/hono-4.13.14.tgz"
    },
    "node_modules/@types/react": {
      "license": "MIT",
      "version": "19.3.3"
    },
    "apps/web/node_modules/hono": {
      "version": "4.12.0"
    }
  }
}
`;

const yarnLockfile = `__metadata:
  version: 8
  cacheKey: 10c0

"@types/react@npm:^19.2.0":
  version: 19.3.3
  resolution: "@types/react@npm:19.3.3"
  languageName: node

"hono@npm:4.13.14":
  version: 4.13.14
  resolution: "hono@npm:4.13.14"

"acme@workspace:.":
  version: 0.0.0-use.local
  resolution: "acme@workspace:."
`;

const bunLockfile = `{
  "lockfileVersion": 1,
  "workspaces": {
    "": { "name": "acme" },
  },
  "packages": {
    "@types/react": ["@types/react@19.3.3", "", {}, "sha512-b"],
    "hono": ["hono@4.13.14", "", {}, "sha512-c"],
    "@acme/web": ["@acme/web@workspace:apps/web"],
  }
}
`;

describe("install drift", () => {
	it.each([
		["pnpm-lock.yaml", pnpmLockfile, ["4.12.0", "4.13.14"]],
		["package-lock.json", npmLockfile, ["4.12.0", "4.13.14"]],
		["yarn.lock", yarnLockfile, ["4.13.14"]],
		["bun.lock", bunLockfile, ["4.13.14"]],
	])("reads resolved versions from %s", (name, lockfile, hono) => {
		const versions = resolvedVersions(name, lockfile);

		expect([...(versions.get("hono") ?? [])].sort()).toEqual(hono);
		expect([...(versions.get("@types/react") ?? [])]).toEqual(["19.3.3"]);
		expect(versions.has("@acme/web")).toBe(false);
	});

	it("names only the packages whose resolved versions differ", () => {
		const snapshot = resolvedVersions("bun.lock", bunLockfile);
		const floating = resolvedVersions(
			"bun.lock",
			bunLockfile.replace("hono@4.13.14", "hono@4.14.0"),
		);

		expect(versionChanges(snapshot, floating)).toEqual([
			{ name: "hono", snapshot: ["4.13.14"], floating: ["4.14.0"] },
		]);
	});

	const failures: ReadonlyArray<
		readonly [
			string | undefined,
			ReadonlyArray<VersionChange> | undefined,
			FailureKind,
		]
	> = [
		[
			"passed",
			[{ name: "hono", snapshot: ["4.13.14"], floating: ["4.14.0"] }],
			"drift",
		],
		["passed", undefined, "drift"],
		["passed", [], "unchanged"],
		["failed", [], "broken"],
		["skipped", [], "unpinned"],
		[undefined, undefined, "unpinned"],
	];

	it.each(failures)(
		"classifies a floating failure pinned %s with %j as %s",
		(pinned, changes, kind) => {
			expect(classifyFailure(pinned, changes)).toBe(kind);
		},
	);

	it("reruns exactly the failed cases by their anchored full names", () => {
		const rerun = rerunArguments([
			{
				file: "/a/install-web.smoke.test.ts",
				name: "install smoke > builds (next) a+b",
				status: "failed",
			},
			{
				file: "/a/install-web.smoke.test.ts",
				name: "install smoke > passes",
				status: "passed",
			},
		]);

		expect(rerun?.files).toEqual(["/a/install-web.smoke.test.ts"]);
		expect(
			new RegExp(rerun?.pattern ?? "").test(
				"install smoke > builds (next) a+b",
			),
		).toBe(true);

		expect(
			new RegExp(rerun?.pattern ?? "").test("install smoke > passes"),
		).toBe(false);

		expect(rerunArguments([])).toBeUndefined();
	});
});

describe("install snapshot trust", () => {
	it("accepts only snapshot paths the shim writes", () => {
		expect(
			lockfileOfSnapshotPath("install-web/builds-next.pnpm-lock.yaml"),
		).toBe("pnpm-lock.yaml");

		expect(lockfileOfSnapshotPath("multi-pm/bun.2.bun.lock")).toBe("bun.lock");
		expect(lockfileOfSnapshotPath("multi-pm/bun.1.bun.lock")).toBeUndefined();
		expect(lockfileOfSnapshotPath("../escape.bun.lock")).toBeUndefined();
		expect(lockfileOfSnapshotPath("install-web/notes.txt")).toBeUndefined();
	});

	it("flags bun packages that resolve anywhere but the registry", () => {
		expect(untrustedResolutions("bun.lock", bunLockfile)).toEqual([]);

		const git = bunLockfile.replace(
			'"hono": ["hono@4.13.14", "", {}, "sha512-c"]',
			'"hono": ["hono@github:honojs/hono#abc", {}, "honojs-hono-abc"]',
		);

		expect(untrustedResolutions("bun.lock", git)).toHaveLength(1);
	});

	it("flags npm packages resolved outside the npm registry", () => {
		expect(untrustedResolutions("package-lock.json", npmLockfile)).toEqual([]);
		expect(
			untrustedResolutions(
				"package-lock.json",
				npmLockfile.replace(
					"https://registry.npmjs.org/hono/-/hono-4.13.14.tgz",
					"https://evil.example/hono.tgz",
				),
			),
		).toHaveLength(1);
	});
});

const shimModule = resolve(import.meta.dirname, "../utils/install-snapshot.ts");

const fakePnpm = `#!/bin/sh
if [ "$2" = "--lockfile-only" ]; then printf '%s' "$FAKE_RESOLVED" > pnpm-lock.yaml; exit 0; fi
if [ "$2" = "--frozen-lockfile" ]; then [ "$(cat pnpm-lock.yaml 2>/dev/null)" = "$FAKE_ACCEPTS" ]; exit $?; fi
exit 3
`;

const shimRoots: string[] = [];

afterEach(() => {
	for (const root of shimRoots.splice(0))
		rmSync(root, { force: true, recursive: true });
});

function shimWorkspace() {
	const root = mkdtempSync(join(tmpdir(), "forge-shim-"));
	shimRoots.push(root);
	const project = join(root, "project");
	const fake = join(root, "pnpm");

	mkdirSync(project);
	mkdirSync(join(root, "snapshots", "demo"), { recursive: true });
	writeFileSync(fake, fakePnpm);
	chmodSync(fake, 0o755);

	const install = (env: Record<string, string>) =>
		spawnSync(process.execPath, [shimModule, "pnpm", fake, "install"], {
			cwd: project,
			env: {
				...process.env,
				FORGE_SMOKE_CASE: "demo/case",
				FORGE_SMOKE_SNAPSHOT: "pinned",
				FORGE_SMOKE_SNAPSHOT_OUT: join(root, "out"),
				FORGE_SMOKE_SNAPSHOT_ROOT: join(root, "snapshots"),
				FORGE_SMOKE_SNAPSHOT_STATE: join(root, "state"),
				...env,
			},
		}).status;

	const records = () =>
		readFileSync(join(root, "out", "installs.jsonl"), "utf-8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));

	const commit = (contents: string) =>
		writeFileSync(
			join(root, "snapshots", "demo", "case.pnpm-lock.yaml"),
			contents,
		);

	const moved = (path: string) => join(root, "out", "snapshots", path);
	return { install, records, commit, moved };
}

describe("install snapshot shim installs", () => {
	it("keeps a snapshot the frozen install accepts", () => {
		const shim = shimWorkspace();
		shim.commit("v1");

		expect(shim.install({ FAKE_ACCEPTS: "v1", FAKE_RESOLVED: "v2" })).toBe(0);
		expect(shim.records()).toMatchObject([
			{ moved: false, status: 0, snapshot: "demo/case.pnpm-lock.yaml" },
		]);

		expect(existsSync(shim.moved("demo/case.pnpm-lock.yaml"))).toBe(false);
	});

	it("moves a stale snapshot and installs the moved lockfile frozen", () => {
		const shim = shimWorkspace();
		shim.commit("v1");

		expect(shim.install({ FAKE_ACCEPTS: "v2", FAKE_RESOLVED: "v2" })).toBe(0);
		expect(shim.records()).toMatchObject([{ moved: true, status: 0 }]);
		expect(readFileSync(shim.moved("demo/case.pnpm-lock.yaml"), "utf-8")).toBe(
			"v2",
		);
	});

	it("publishes no lockfile whose frozen install fails", () => {
		const shim = shimWorkspace();

		expect(shim.install({ FAKE_ACCEPTS: "never", FAKE_RESOLVED: "v2" })).toBe(
			1,
		);

		expect(shim.records()).toMatchObject([{ moved: false, status: 1 }]);
		expect(existsSync(shim.moved("demo/case.pnpm-lock.yaml"))).toBe(false);
	});

	it("never resolves in strict mode", () => {
		const shim = shimWorkspace();

		expect(
			shim.install({
				FAKE_ACCEPTS: "v2",
				FAKE_RESOLVED: "v2",
				FORGE_SMOKE_SNAPSHOT: "strict",
			}),
		).toBe(1);

		expect(shim.records()).toMatchObject([{ moved: false, status: 1 }]);
	});

	it("reuses the previous install's snapshot when the lockfile in place is unchanged", () => {
		const shim = shimWorkspace();
		shim.commit("v1");

		const env = { FAKE_ACCEPTS: "v1", FAKE_RESOLVED: "v2" };
		expect(shim.install(env)).toBe(0);
		expect(shim.install(env)).toBe(0);

		expect(shim.records()).toMatchObject([
			{ install: 1, moved: false, snapshot: "demo/case.pnpm-lock.yaml" },
			{ install: 2, moved: false, snapshot: "demo/case.pnpm-lock.yaml" },
		]);
	});
});
