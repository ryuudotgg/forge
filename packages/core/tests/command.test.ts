import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { describe, expect, it, vi } from "vitest";
import { CommandProbe, readPersistedCommandVersions } from "../src/command";
import { Subprocess } from "../src/subprocess";
import { withTempDir, writeJson, writeText } from "./harness";

const subprocessLayer = Subprocess.Default.pipe(
	Layer.provide(NodeServices.layer),
);

const commandLayer = CommandProbe.Default.pipe(Layer.provide(subprocessLayer));

describe("CommandProbe", () => {
	it("maps a missing binary to a CommandProbeError", async () => {
		const error = await Effect.runPromise(
			CommandProbe.readVersion("forge-test-missing-binary-4242").pipe(
				Effect.flip,
				Effect.provide(commandLayer),
			),
		);

		expect(error._tag).toBe("CommandProbeError");
		expect(error.command).toBe("forge-test-missing-binary-4242");
		expect(error.message).toContain("Command Probe Failed");
		expect(error.detail.length).toBeGreaterThan(0);
	});

	it("probes with Corepack auto-pin off so a version read never edits package.json", async () => {
		await withTempDir("command-probe-corepack", async (root) => {
			const shim = join(root, "pm");
			await writeText(
				shim,
				`#!/bin/sh\necho "1.\${COREPACK_ENABLE_AUTO_PIN:-unset}.0"\n`,
			);

			await chmod(shim, 0o755);
			vi.stubEnv("COREPACK_ENABLE_AUTO_PIN", "1");

			try {
				const version = await Effect.runPromise(
					CommandProbe.readVersion(shim).pipe(Effect.provide(commandLayer)),
				);

				expect(version).toBe("1.0.0");
			} finally {
				vi.unstubAllEnvs();
			}
		});
	});

	it("reads and normalizes a command version asynchronously", async () => {
		const version = await Effect.runPromise(
			CommandProbe.readVersion(process.execPath).pipe(
				Effect.provide(commandLayer),
			),
		);

		expect(version).toBe(process.versions.node);
	});
});

async function readPersisted(
	directory: string,
	runtimeCommandName = "bun",
	packageManagerCommandName = "pnpm",
) {
	return Effect.runPromise(
		readPersistedCommandVersions(
			directory,
			runtimeCommandName,
			packageManagerCommandName,
		).pipe(Effect.provide(NodeServices.layer)),
	);
}

describe("readPersistedCommandVersions", () => {
	it("returns an empty record when package.json and .nvmrc are absent", async () => {
		await withTempDir("command-persisted-missing", async (directory) => {
			expect(await readPersisted(directory)).toEqual({});
		});
	});

	it("returns an empty record when package.json fails schema decoding", async () => {
		await withTempDir("command-persisted-invalid", async (directory) => {
			await writeJson(join(directory, "package.json"), { engines: 42 });
			expect(await readPersisted(directory)).toEqual({});
		});
	});

	it("returns an empty record when engines and packageManager are absent", async () => {
		await withTempDir("command-persisted-empty", async (directory) => {
			await writeJson(join(directory, "package.json"), {});
			expect(await readPersisted(directory)).toEqual({});
		});
	});

	it("returns the configured runtime engine as a partial record", async () => {
		await withTempDir("command-persisted-runtime", async (directory) => {
			await writeJson(join(directory, "package.json"), {
				engines: { bun: "1.2.20" },
			});

			expect(await readPersisted(directory)).toEqual({ bun: "1.2.20" });
		});
	});

	it("ignores engines that do not include the configured runtime", async () => {
		await withTempDir("command-persisted-other-runtime", async (directory) => {
			await writeJson(join(directory, "package.json"), {
				engines: { node: ">=22" },
			});

			expect(await readPersisted(directory)).toEqual({});
		});
	});

	it("extracts a matching package manager version as a partial record", async () => {
		await withTempDir("command-persisted-manager", async (directory) => {
			await writeJson(join(directory, "package.json"), {
				packageManager: "pnpm@10.14.0",
			});

			expect(await readPersisted(directory)).toEqual({ pnpm: "10.14.0" });
		});
	});

	it("ignores a package manager with a different prefix", async () => {
		await withTempDir("command-persisted-other-manager", async (directory) => {
			await writeJson(join(directory, "package.json"), {
				packageManager: "npm@11.5.1",
			});

			expect(await readPersisted(directory)).toEqual({});
		});
	});

	it("reads the first .nvmrc version past comments without its v prefix", async () => {
		await withTempDir("command-persisted-nvmrc", async (directory) => {
			await writeText(
				join(directory, ".nvmrc"),
				"# Reviewed in 2026\n  v22.18.0 # LTS\n",
			);

			expect(await readPersisted(directory)).toEqual({ node: "22.18.0" });
		});
	});

	it("ignores an empty .nvmrc", async () => {
		await withTempDir("command-persisted-empty-nvmrc", async (directory) => {
			await writeText(join(directory, ".nvmrc"), " \n");
			expect(await readPersisted(directory)).toEqual({});
		});
	});

	it("assembles runtime, package manager, and node versions", async () => {
		await withTempDir("command-persisted-full", async (directory) => {
			await writeJson(join(directory, "package.json"), {
				engines: { bun: "1.2.20" },
				packageManager: "pnpm@10.14.0",
			});

			await writeText(join(directory, ".nvmrc"), "v22.18.0\n");

			expect(await readPersisted(directory)).toEqual({
				bun: "1.2.20",
				pnpm: "10.14.0",
				node: "22.18.0",
			});
		});
	});
});
