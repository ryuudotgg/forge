import { createHash } from "node:crypto";
import {
	chmod,
	mkdir,
	mkdtemp,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, PlatformError } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Lockfile } from "../src/state";
import {
	dependencyDeclarations,
	previousRender,
	readUserReferences,
	workspacePatterns,
} from "../src/workspace-references";

let projectRoot = "";

const bases = new Map<string, string>();

const readBase = (hash: string) => {
	const content = bases.get(hash);
	return content === undefined
		? Effect.fail({ missingBase: hash })
		: Effect.succeed(content);
};

function hashOf(content: string): string {
	return createHash("sha256").update(content).digest("hex");
}

function manifest(dependencies: Record<string, string>): string {
	return `${JSON.stringify({ name: "fixture", dependencies }, null, 2)}\n`;
}

async function writeProjectFile(path: string, content: string) {
	await mkdir(join(projectRoot, path, ".."), { recursive: true });
	await writeFile(join(projectRoot, path), content);
}

function managed(path: string, content: string, base = true): Lockfile {
	const hash = hashOf(content);
	if (base) bases.set(hash, content);

	return {
		schemaVersion: 1,
		artifacts: {
			[`project:file:${path}`]: {
				definitionIds: ["root"],
				hash,
				kind: "surface",
				path,
				...(base
					? { base: { hash, mergeKind: "json", semanticsVersion: 1 } }
					: {}),
			},
		},
	};
}

function run<A, E>(
	effect: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>,
): Promise<A> {
	return Effect.runPromise(
		Effect.gen(function* () {
			return yield* effect(yield* FileSystem.FileSystem);
		}).pipe(Effect.provide(NodeServices.layer)),
	);
}

beforeEach(async () => {
	projectRoot = await mkdtemp(join(tmpdir(), "forge-references-"));
	bases.clear();
});

afterEach(async () => {
	await rm(projectRoot, { force: true, recursive: true });
});

describe("dependencyDeclarations", () => {
	it("reads every dependency section and ignores what is not a manifest", () => {
		expect(
			dependencyDeclarations(
				JSON.stringify({
					dependencies: { a: "1" },
					devDependencies: { b: "catalog:" },
					peerDependencies: { c: "1" },
					optionalDependencies: { d: "1" },
				}),
			),
		).toEqual([
			{ section: "dependencies", name: "a", specifier: "1" },
			{ section: "devDependencies", name: "b", specifier: "catalog:" },
			{ section: "peerDependencies", name: "c", specifier: "1" },
			{ section: "optionalDependencies", name: "d", specifier: "1" },
		]);

		expect(dependencyDeclarations("{")).toEqual([]);
		expect(dependencyDeclarations(undefined)).toEqual([]);
	});
});

describe("workspacePatterns", () => {
	it.each([
		[
			'packages:\n  - "apps/*"\n  - lib\n\ncatalog:\n  a: 1\n',
			["apps/*", "lib"],
		],
		['packages: ["apps/*", libs/{a,b}] # flow\n', ["apps/*", "libs/{a,b}"]],
		[
			'packages: # list\n  - "apps/*" # main app\n  - pkg-?\n',
			["apps/*", "pkg-?"],
		],
		[
			"packages:\n- services/*\n- tools\ncatalog:\n  a: 1\n",
			["services/*", "tools"],
		],
		['packages: [\n  "apps/*", # web\n  libs/*\n]\n', ["apps/*", "libs/*"]],
	])("reads pnpm packages from %j", (content, patterns) => {
		expect(workspacePatterns(content, undefined)).toEqual({
			patterns,
			understood: true,
		});
	});

	it("falls back to root workspaces, then Forge's layout", () => {
		expect(
			workspacePatterns(undefined, JSON.stringify({ workspaces: ["web/*"] }))
				.patterns,
		).toEqual(["web/*"]);

		expect(
			workspacePatterns(
				undefined,
				JSON.stringify({ workspaces: { packages: ["libs/**"] } }),
			).patterns,
		).toEqual(["libs/**"]);

		expect(workspacePatterns(undefined, "{}")).toEqual({
			patterns: ["apps/*", "packages/*", "tooling/*"],
			understood: true,
		});
	});

	it("marks a packages key it cannot read as not understood", () => {
		expect(workspacePatterns("packages: !!seq\n", undefined).understood).toBe(
			false,
		);
	});
});

describe("previousRender", () => {
	it("reads the stored base of a managed file", async () => {
		const content = manifest({ vitest: "catalog:" });
		const lockfile = managed("package.json", content);

		await expect(
			run((fs) =>
				previousRender(fs, readBase, projectRoot, lockfile, "package.json"),
			),
		).resolves.toBe(content);
	});

	it("falls back to the file on disk only while it matches Forge's hash", async () => {
		const content = manifest({ vitest: "catalog:" });
		const lockfile = managed("package.json", content, false);
		await writeProjectFile("package.json", content);

		await expect(
			run((fs) =>
				previousRender(fs, readBase, projectRoot, lockfile, "package.json"),
			),
		).resolves.toBe(content);

		await writeProjectFile("package.json", manifest({ edited: "1" }));

		await expect(
			run((fs) =>
				previousRender(fs, readBase, projectRoot, lockfile, "package.json"),
			),
		).resolves.toBeUndefined();
	});
});

describe("previousRender without its stored base", () => {
	it("uses the file on disk while it still matches the base hash", async () => {
		const content = manifest({ superjson: "catalog:" });
		const lockfile = managed("pnpm-workspace.yaml", content);
		bases.clear();
		await writeProjectFile("pnpm-workspace.yaml", content);

		await expect(
			run((fs) =>
				previousRender(
					fs,
					readBase,
					projectRoot,
					lockfile,
					"pnpm-workspace.yaml",
				),
			),
		).resolves.toBe(content);
	});
});

describe("readUserReferences", () => {
	it("counts names a user wrote and skips the ones Forge wrote", async () => {
		const forge = manifest({ typescript: "catalog:", vitest: "catalog:" });
		const lockfile = managed("apps/web/package.json", forge);

		await writeProjectFile(
			"apps/web/package.json",
			manifest({
				superjson: "catalog:",
				typescript: "catalog:",
				vitest: "catalog:",
			}),
		);

		await writeProjectFile(
			"packages/shared/package.json",
			manifest({ "left-pad": "^1.3.0" }),
		);

		await writeProjectFile(
			"packages/shared/node_modules/dep/package.json",
			manifest({ hidden: "1" }),
		);

		await writeProjectFile(
			"apps/gone/package.json",
			manifest({ removed: "1" }),
		);

		const { names } = await run((fs) =>
			readUserReferences(fs, readBase, projectRoot, lockfile, ["apps/gone"]),
		);

		expect([...names].sort()).toEqual(["left-pad", "removed", "superjson"]);
	});

	it("skips an untouched manifest that leaves with its removed root", async () => {
		const forge = manifest({ vite: "catalog:" });
		const lockfile = managed("apps/gone/package.json", forge);
		await writeProjectFile("apps/gone/package.json", forge);

		const { names } = await run((fs) =>
			readUserReferences(fs, readBase, projectRoot, lockfile, ["apps/gone"]),
		);

		expect([...names]).toEqual([]);
	});

	it("keeps every name of an edited manifest that stays behind in a removed root", async () => {
		const lockfile = managed(
			"apps/gone/package.json",
			manifest({ vite: "catalog:" }),
		);

		await writeProjectFile(
			"apps/gone/package.json",
			manifest({ vite: "catalog:", zod: "catalog:" }),
		);

		const { names } = await run((fs) =>
			readUserReferences(fs, readBase, projectRoot, lockfile, ["apps/gone"]),
		);

		expect([...names].sort()).toEqual(["vite", "zod"]);
	});

	it("counts a Forge dependency the user moved to another section", async () => {
		const lockfile = managed(
			"package.json",
			`${JSON.stringify({ devDependencies: { vitest: "catalog:" } }, null, 2)}\n`,
		);

		await writeProjectFile(
			"package.json",
			`${JSON.stringify({ dependencies: { vitest: "catalog:" } }, null, 2)}\n`,
		);

		const { names } = await run((fs) =>
			readUserReferences(fs, readBase, projectRoot, lockfile, []),
		);

		expect([...names]).toEqual(["vitest"]);
	});

	it("reads only the packages its workspace globs name", async () => {
		await writeProjectFile(
			"pnpm-workspace.yaml",
			'packages:\n  - "libs/**"\n  - "!libs/skip"\n',
		);

		await writeProjectFile("libs/a/b/package.json", manifest({ deep: "1" }));
		await writeProjectFile(
			"libs/skip/package.json",
			manifest({ skipped: "1" }),
		);

		await writeProjectFile(
			"examples/demo/package.json",
			manifest({ vite: "1" }),
		);

		const { names } = await run((fs) =>
			readUserReferences(
				fs,
				readBase,
				projectRoot,
				{ schemaVersion: 1, artifacts: {} },
				[],
			),
		);

		expect([...names]).toEqual(["deep"]);
	});

	it("keeps every name of a merged manifest in a removed root that apply retains", async () => {
		const forge = manifest({ vite: "catalog:" });
		const merged = manifest({ vite: "catalog:", zod: "catalog:" });
		const lockfile = managed("apps/gone/package.json", forge);
		const artifact = lockfile.artifacts["project:file:apps/gone/package.json"];
		if (artifact === undefined) throw new Error("Missing Artifact: apps/gone");

		await writeProjectFile("apps/gone/package.json", merged);

		const { names } = await run((fs) =>
			readUserReferences(
				fs,
				readBase,
				projectRoot,
				{
					schemaVersion: 1,
					artifacts: {
						"project:file:apps/gone/package.json": {
							...artifact,
							hash: hashOf(merged),
						},
					},
				},
				["apps/gone"],
			),
		);

		expect([...names].sort()).toEqual(["vite", "zod"]);
	});

	it("matches question marks and brace alternatives in workspace globs", async () => {
		await writeProjectFile(
			"pnpm-workspace.yaml",
			'packages:\n  - "pkg-?"\n  - "libs/{a,b}"\n',
		);

		await writeProjectFile("pkg-1/package.json", manifest({ one: "1" }));
		await writeProjectFile("pkg-10/package.json", manifest({ ten: "1" }));
		await writeProjectFile("libs/b/package.json", manifest({ bee: "1" }));
		await writeProjectFile("libs/c/package.json", manifest({ sea: "1" }));

		const { names } = await run((fs) =>
			readUserReferences(
				fs,
				readBase,
				projectRoot,
				{ schemaVersion: 1, artifacts: {} },
				[],
			),
		);

		expect([...names].sort()).toEqual(["bee", "one"]);
	});

	it("reports an incomplete scan when a directory cannot be inspected", async () => {
		const references = await Effect.runPromise(
			readUserReferences(
				FileSystem.makeNoop({
					realPath: (path) => Effect.succeed(path),
					readFileString: (path) =>
						Effect.succeed(
							path.endsWith(".yaml") ? "packages:\n  - services/*\n" : "{}",
						),
					readDirectory: () => Effect.succeed(["api"]),
					stat: () =>
						Effect.fail(
							PlatformError.systemError({
								_tag: "PermissionDenied",
								module: "FileSystem",
								method: "stat",
							}),
						),
				}),
				readBase,
				"/project",
				{ schemaVersion: 1, artifacts: {} },
				[],
			),
		);

		expect(references.complete).toBe(false);
	});

	it("matches bracket classes in workspace globs", async () => {
		await writeProjectFile(
			"pnpm-workspace.yaml",
			'packages:\n  - "services/api-[12]"\n  - "tools/[!x]*"\n',
		);

		await writeProjectFile(
			"services/api-1/package.json",
			manifest({ one: "1" }),
		);
		await writeProjectFile(
			"services/api-3/package.json",
			manifest({ three: "1" }),
		);
		await writeProjectFile("tools/kit/package.json", manifest({ kit: "1" }));
		await writeProjectFile("tools/xray/package.json", manifest({ xray: "1" }));

		const references = await run((fs) =>
			readUserReferences(
				fs,
				readBase,
				projectRoot,
				{ schemaVersion: 1, artifacts: {} },
				[],
			),
		);

		expect([...references.names].sort()).toEqual(["kit", "one"]);
		expect(references.complete).toBe(true);
	});

	it("reports an incomplete scan for an extglob it cannot expand", async () => {
		await writeProjectFile(
			"pnpm-workspace.yaml",
			'packages:\n  - "services/@(api|web)"\n',
		);

		const references = await run((fs) =>
			readUserReferences(
				fs,
				readBase,
				projectRoot,
				{ schemaVersion: 1, artifacts: {} },
				[],
			),
		);

		expect(references.complete).toBe(false);
	});

	it("treats a pattern with an unmatched brace as a literal name", async () => {
		await writeProjectFile(
			"pnpm-workspace.yaml",
			'packages:\n  - "packages/{staging"\n',
		);

		await writeProjectFile(
			"packages/{staging/package.json",
			manifest({ staged: "1" }),
		);

		const { names } = await run((fs) =>
			readUserReferences(
				fs,
				readBase,
				projectRoot,
				{ schemaVersion: 1, artifacts: {} },
				[],
			),
		);

		expect([...names]).toEqual(["staged"]);
	});

	it("reports an incomplete scan when a manifest cannot be read", async () => {
		const path = join(projectRoot, "packages/locked/package.json");
		await writeProjectFile(
			"packages/locked/package.json",
			manifest({ a: "1" }),
		);

		await chmod(path, 0o000);

		try {
			const references = await run((fs) =>
				readUserReferences(
					fs,
					readBase,
					projectRoot,
					{ schemaVersion: 1, artifacts: {} },
					[],
				),
			);

			expect(references.complete).toBe(false);
		} finally {
			await chmod(path, 0o644);
		}
	});

	it("still reads a package whose alias the workspace excludes", async () => {
		await writeProjectFile(
			"pnpm-workspace.yaml",
			'packages:\n  - "packages/alias/**"\n  - "packages/real/**"\n  - "!packages/alias/**"\n',
		);

		await writeProjectFile(
			"packages/real/nested/package.json",
			manifest({ real: "1" }),
		);

		await symlink(
			join(projectRoot, "packages", "real"),
			join(projectRoot, "packages", "alias"),
		);

		const { names } = await run((fs) =>
			readUserReferences(
				fs,
				readBase,
				projectRoot,
				{ schemaVersion: 1, artifacts: {} },
				[],
			),
		);

		expect([...names]).toEqual(["real"]);
	});

	it("stays inside the project when a symlink points outside it", async () => {
		const outside = await mkdtemp(join(tmpdir(), "forge-references-outside-"));
		try {
			await writeFile(
				join(outside, "package.json"),
				manifest({ outside: "1" }),
			);

			await mkdir(join(projectRoot, "packages"), { recursive: true });
			await symlink(outside, join(projectRoot, "packages", "linked"));
			await symlink(projectRoot, join(projectRoot, "packages", "loop"));
			await mkdir(join(projectRoot, "packages", "pointer"), {
				recursive: true,
			});

			await symlink(
				join(outside, "package.json"),
				join(projectRoot, "packages", "pointer", "package.json"),
			);

			await writeProjectFile("package.json", manifest({ inside: "1" }));

			const { names } = await run((fs) =>
				readUserReferences(
					fs,
					readBase,
					projectRoot,
					{ schemaVersion: 1, artifacts: {} },
					[],
				),
			);

			expect([...names]).toEqual(["inside"]);
		} finally {
			await rm(outside, { force: true, recursive: true });
		}
	});
});
