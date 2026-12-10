import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	CommandProbe,
	CommandProbeError,
	checkPackageManager,
	checkPackageManagerInstalled,
	checkRuntime,
	defaultDependencyFormat,
	dependencyFormatFor,
	Environment,
	type PackageManager,
	packageManagerAddDevCommand,
	packageManagerExecCommand,
	packageManagerInstallCommand,
	packageManagerRemoveCommand,
	packageManagers,
	packageManagerViewCommand,
	runtimeCommand,
	Subprocess,
	SubprocessError,
} from "../src/index";

function probeLayer(versions: Record<string, string>, probed: string[]) {
	return Layer.succeed(
		CommandProbe,
		CommandProbe.of({
			readVersion: (command: string) =>
				Effect.sync(() => {
					probed.push(command);
					return versions[command] ?? "1.0.0";
				}),
		}),
	);
}

const successfulProbeLayer = probeLayer({ pnpm: "10.4.0" }, []);

const failingProbeLayer = Layer.succeed(
	CommandProbe,
	CommandProbe.of({
		readVersion: (command: string) =>
			Effect.fail(
				new CommandProbeError({
					command,
					reason: "probe-failed",
					detail: "missing",
				}),
			),
	}),
);

const timedOutProbeLayer = CommandProbe.Default.pipe(
	Layer.provide(
		Layer.succeed(
			Subprocess,
			Subprocess.of({
				run: (input) =>
					Effect.fail(
						new SubprocessError({
							command: input.command,
							args: input.args,
							reason: "timeout-error",
							timeoutMs: input.timeoutMs,
							elapsedMs: input.timeoutMs,
						}),
					),
			}),
		),
	),
);

type PathEntries = ReadonlyArray<readonly [string, number]>;

interface PathDirectories {
	readonly first: string;
	readonly second: string;
}

async function withPath(
	entries: { readonly first: PathEntries; readonly second: PathEntries },
	run: (path: string, directories: PathDirectories) => Promise<void>,
) {
	const root = await mkdtemp(join(tmpdir(), "forge-path-"));
	const directories = {
		first: join(root, "first"),
		second: join(root, "second"),
	};

	const layout: ReadonlyArray<readonly [string, PathEntries]> = [
		[directories.first, entries.first],
		[directories.second, entries.second],
	];

	try {
		for (const [directory, files] of layout) {
			await mkdir(directory, { recursive: true });

			for (const [name, mode] of files) {
				await writeFile(join(directory, name), "");
				await chmod(join(directory, name), mode);
			}
		}

		await run(
			[directories.first, directories.second].join(delimiter),
			directories,
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

async function withPlatform(
	platform: NodeJS.Platform,
	run: () => Promise<void>,
) {
	const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
	Object.defineProperty(process, "platform", {
		configurable: true,
		value: platform,
	});

	try {
		await run();
	} finally {
		if (descriptor !== undefined)
			Object.defineProperty(process, "platform", descriptor);
	}
}

function installed(pm: PackageManager, path: string) {
	vi.stubEnv("PATH", path);
	return Effect.runPromise(
		checkPackageManagerInstalled(pm).pipe(
			Effect.provide(Layer.mergeAll(Environment.Default, NodeServices.layer)),
		),
	);
}

function withProcessVersion(
	name: string,
	value: string | undefined,
	run: () => void,
) {
	const descriptor = Object.getOwnPropertyDescriptor(process.versions, name);

	if (value === undefined) Reflect.deleteProperty(process.versions, name);
	else
		Object.defineProperty(process.versions, name, {
			configurable: true,
			enumerable: true,
			value,
		});

	try {
		run();
	} finally {
		if (descriptor === undefined)
			Reflect.deleteProperty(process.versions, name);
		else Object.defineProperty(process.versions, name, descriptor);
	}
}

describe("environment", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("builds mutable install commands for every package manager", () => {
		expect(
			Object.values(packageManagers).map(({ displayName }) =>
				packageManagerInstallCommand(displayName),
			),
		).toEqual([
			{ command: "pnpm", args: ["install", "--no-frozen-lockfile"] },
			{ command: "npm", args: ["install"] },
			{ command: "yarn", args: ["install", "--no-immutable"] },
			{ command: "bun", args: ["install"] },
		]);
	});

	it("executes a local binary through every package manager", () => {
		expect(
			Object.values(packageManagers).map(({ displayName }) =>
				packageManagerExecCommand(displayName, "formatter", [
					"--write",
					"./file.ts",
				]),
			),
		).toEqual([
			{ command: "pnpm", args: ["exec", "formatter", "--write", "./file.ts"] },
			{
				command: "npm",
				args: ["exec", "--no", "--", "formatter", "--write", "./file.ts"],
			},
			{ command: "yarn", args: ["exec", "formatter", "--write", "./file.ts"] },
			{ command: "bun", args: ["x", "formatter", "--write", "./file.ts"] },
		]);
	});

	it("checks the current runtime through the service", async () => {
		const result = await Effect.runPromise(
			Environment.checkRuntime.pipe(Effect.provide(Environment.Default)),
		);

		expect(result).toEqual({
			ok: true,
			message: `Node.js v${process.versions.node}`,
		});
	});

	it("reports unparseable and unsupported current runtime versions", () => {
		withProcessVersion("node", "not-semver", () => {
			expect(checkRuntime()).toEqual({
				ok: false,
				message: "We couldn't tell which Node.js version you're running.",
			});
		});

		withProcessVersion("node", "21.9.0", () => {
			expect(checkRuntime()).toEqual({
				ok: false,
				message:
					"You need Node.js 22 or later to forge a project, but you're running v21.9.0.",
			});
		});
	});

	it("refuses Windows before reading the runtime version", async () => {
		await withPlatform("win32", async () => {
			withProcessVersion("node", "not-semver", () => {
				expect(checkRuntime()).toEqual({
					ok: false,
					message:
						"Forge doesn't support Windows yet, but you can run it inside WSL.",
				});
			});
		});
	});

	it("detects Bun and Deno before falling back to Node.js", () => {
		withProcessVersion("bun", "1.2.3", () => {
			expect(checkRuntime()).toEqual({ ok: true, message: "Bun v1.2.3" });
		});

		withProcessVersion("deno", "2.1.0", () => {
			expect(checkRuntime()).toEqual({ ok: true, message: "Deno v2.1.0" });
		});
	});

	it("checks package managers through an injectable command probe", async () => {
		const result = await Effect.runPromise(
			Environment.checkPackageManager("pnpm").pipe(
				Effect.provide(
					Layer.mergeAll(successfulProbeLayer, Environment.Default),
				),
			),
		);

		expect(result).toEqual({
			ok: true,
			message: "pnpm v10.4.0",
		});
	});

	it("finds an installed package manager on PATH without running it", async () => {
		await withPath({ first: [], second: [["yarn", 0o755]] }, async (path) => {
			expect(await installed("Yarn", path)).toEqual({
				ok: true,
				message: "Yarn is installed.",
			});
		});
	});

	it("reports a package manager missing from every PATH directory", async () => {
		await withPath({ first: [["pnpm", 0o755]], second: [] }, async (path) => {
			expect(await installed("Yarn", path)).toEqual({
				ok: false,
				message:
					"You don't have Yarn installed, please install it and try again.",
			});
		});
	});

	it("doesn't count a file on PATH that isn't executable", async () => {
		await withPath({ first: [["yarn", 0o644]], second: [] }, async (path) => {
			expect((await installed("Yarn", path)).ok).toBe(false);
		});
	});

	it("doesn't count a directory named after the command", async () => {
		await withPath({ first: [], second: [] }, async (path, directories) => {
			await mkdir(join(directories.first, "yarn"));
			expect((await installed("Yarn", path)).ok).toBe(false);
		});
	});

	it("honours PATHEXT on Windows", async () => {
		await withPath(
			{ first: [["yarn.CMD", 0o644]], second: [] },
			async (_path, directories) => {
				const path = [directories.first, directories.second].join(";");

				await withPlatform("win32", async () => {
					vi.stubEnv("PATHEXT", ".EXE;.CMD");
					expect((await installed("Yarn", path)).ok).toBe(true);

					vi.stubEnv("PATHEXT", ".EXE");
					expect((await installed("Yarn", path)).ok).toBe(false);
				});
			},
		);
	});

	it("probes the command mapped from the display name", async () => {
		const probed: string[] = [];

		const yarn = await Effect.runPromise(
			Environment.checkPackageManager("Yarn").pipe(
				Effect.provide(
					Layer.mergeAll(
						probeLayer({ yarn: "4.9.1", bun: "1.2.0" }, probed),
						Environment.Default,
					),
				),
			),
		);

		const bun = await Effect.runPromise(
			Environment.checkPackageManager("Bun").pipe(
				Effect.provide(
					Layer.mergeAll(
						probeLayer({ yarn: "4.9.1", bun: "1.2.0" }, probed),
						Environment.Default,
					),
				),
			),
		);

		expect(probed).toEqual(["yarn", "bun"]);
		expect(yarn).toEqual({ ok: true, message: "Yarn v4.9.1" });
		expect(bun).toEqual({ ok: true, message: "Bun v1.2.0" });
	});

	it("rejects package manager versions below the minimum major", async () => {
		const result = await Effect.runPromise(
			Environment.checkPackageManager("pnpm").pipe(
				Effect.provide(
					Layer.mergeAll(
						probeLayer({ pnpm: "9.0.0" }, []),
						Environment.Default,
					),
				),
			),
		);

		expect(result).toEqual({
			ok: false,
			message:
				"You need pnpm v10 or later to forge a project, but you're running v9.0.0.",
		});
	});

	it("accepts a package manager version at exactly the minimum major", async () => {
		const result = await Effect.runPromise(
			Environment.checkPackageManager("pnpm").pipe(
				Effect.provide(
					Layer.mergeAll(
						probeLayer({ pnpm: "10.0.0" }, []),
						Environment.Default,
					),
				),
			),
		);

		expect(result).toEqual({ ok: true, message: "pnpm v10.0.0" });
	});

	it("rejects version output it can't parse", async () => {
		for (const garbage of ["unexpected output", "", "v.1.2", "10a.0.0"]) {
			const result = await Effect.runPromise(
				Environment.checkPackageManager("pnpm").pipe(
					Effect.provide(
						Layer.mergeAll(
							probeLayer({ pnpm: garbage }, []),
							Environment.Default,
						),
					),
				),
			);

			expect(result).toEqual({
				ok: false,
				message: "We couldn't tell which pnpm version you're running.",
			});
		}
	});

	it("accepts a bare major version", async () => {
		const result = await Effect.runPromise(
			Environment.checkPackageManager("pnpm").pipe(
				Effect.provide(
					Layer.mergeAll(probeLayer({ pnpm: "10" }, []), Environment.Default),
				),
			),
		);

		expect(result).toEqual({ ok: true, message: "pnpm v10" });
	});

	it("returns a friendly missing-package-manager result on probe failure", async () => {
		const result = await Effect.runPromise(
			Environment.checkPackageManager("Bun").pipe(
				Effect.provide(Layer.mergeAll(failingProbeLayer, Environment.Default)),
			),
		);

		expect(result).toEqual({
			ok: false,
			message: "You don't have Bun installed, please install it and try again.",
		});
	});

	it("treats a probe timeout exactly like a missing package manager", async () => {
		const result = await Effect.runPromise(
			Environment.checkPackageManager("pnpm").pipe(
				Effect.provide(Layer.mergeAll(timedOutProbeLayer, Environment.Default)),
			),
		);

		expect(result).toEqual({
			ok: false,
			message:
				"You don't have pnpm installed, please install it and try again.",
		});
	});

	it("reads the raw package manager version through the probe", async () => {
		const version = await Effect.runPromise(
			Environment.readPackageManagerVersion("pnpm").pipe(
				Effect.provide(
					Layer.mergeAll(successfulProbeLayer, Environment.Default),
				),
			),
		);

		expect(version).toBe("10.4.0");
	});

	it("maps runtime display names to commands", () => {
		expect(runtimeCommand("Node.js")).toBe("node");
		expect(runtimeCommand("Bun")).toBe("bun");
		expect(runtimeCommand("Deno")).toBe("deno");
	});

	it("maps every package manager to its dev-dependency add command", () => {
		expect(
			Object.values(packageManagers).map(({ displayName }) => [
				displayName,
				packageManagerAddDevCommand(displayName, "@acme/forge-sentry"),
			]),
		).toEqual([
			[
				"pnpm",
				{
					command: "pnpm",
					args: ["add", "-D", "-w", "@acme/forge-sentry"],
				},
			],
			[
				"npm",
				{ command: "npm", args: ["install", "-D", "@acme/forge-sentry"] },
			],
			["Yarn", { command: "yarn", args: ["add", "-D", "@acme/forge-sentry"] }],
			["Bun", { command: "bun", args: ["add", "-d", "@acme/forge-sentry"] }],
		]);
	});

	it("maps every package manager to its latest release view command", () => {
		expect(
			Object.values(packageManagers).map(({ displayName }) => [
				displayName,
				packageManagerViewCommand(displayName, "@acme/forge-sentry"),
			]),
		).toEqual([
			[
				"pnpm",
				{
					command: "pnpm",
					args: [
						"view",
						"@acme/forge-sentry@latest",
						"version",
						"_npmUser.name",
						"--json",
					],
				},
			],
			[
				"npm",
				{
					command: "npm",
					args: [
						"view",
						"@acme/forge-sentry@latest",
						"version",
						"_npmUser.name",
						"--json",
					],
				},
			],
			[
				"Yarn",
				{
					command: "yarn",
					args: [
						"npm",
						"info",
						"@acme/forge-sentry@latest",
						"--fields",
						"version",
						"--json",
					],
				},
			],
			[
				"Bun",
				{
					command: "bun",
					args: ["info", "@acme/forge-sentry@latest", "--json"],
				},
			],
		]);
	});

	it("maps every package manager to its dependency remove command", () => {
		expect(
			Object.values(packageManagers).map(({ displayName }) => [
				displayName,
				packageManagerRemoveCommand(displayName, "@acme/forge-sentry"),
			]),
		).toEqual([
			["pnpm", { command: "pnpm", args: ["remove", "@acme/forge-sentry"] }],
			["npm", { command: "npm", args: ["uninstall", "@acme/forge-sentry"] }],
			["Yarn", { command: "yarn", args: ["remove", "@acme/forge-sentry"] }],
			["Bun", { command: "bun", args: ["remove", "@acme/forge-sentry"] }],
		]);
	});

	it("derives the dependency format from the package manager", () => {
		expect(dependencyFormatFor("npm")).toEqual({
			useCatalog: false,
			useWorkspaceProtocol: false,
		});

		expect(dependencyFormatFor("pnpm")).toEqual({
			useCatalog: true,
			useWorkspaceProtocol: true,
		});

		expect(dependencyFormatFor("Yarn")).toEqual({
			useCatalog: false,
			useWorkspaceProtocol: true,
		});

		expect(dependencyFormatFor("Bun")).toEqual({
			useCatalog: false,
			useWorkspaceProtocol: true,
		});

		expect(dependencyFormatFor("not-a-pm")).toEqual(defaultDependencyFormat);
		expect(dependencyFormatFor(undefined)).toEqual(defaultDependencyFormat);
	});

	it("preserves the runtime wrapper and exposes package checks as effects", async () => {
		const layer = Layer.mergeAll(successfulProbeLayer, Environment.Default);

		const runtime = Effect.runSync(
			Environment.checkRuntime.pipe(Effect.provide(Environment.Default)),
		);

		const packageManager = await Effect.runPromise(
			Environment.checkPackageManager("pnpm").pipe(Effect.provide(layer)),
		);

		const checked = await Effect.runPromise(
			checkPackageManager("pnpm").pipe(Effect.provide(layer)),
		);

		expect(checkRuntime()).toEqual(runtime);
		expect(checkRuntime().ok).toBe(true);
		expect(checked).toEqual(packageManager);
	});
});
