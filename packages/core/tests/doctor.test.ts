import { realpath, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { doctorPackages } from "../src/doctor/packages";
import { withTempDir, writeJson } from "./harness";
import { nodeServices } from "./layers";

it("checks peers in the consumer's pnpm store entry without using unrelated hoists", async () => {
	await withTempDir("doctor-peers", async (directory) => {
		const root = await realpath(directory);
		const store = join(root, "node_modules/.pnpm");
		const deps = join(store, "vite@8.4.4/node_modules");
		await writeJson(join(root, "package.json"), {
			packageManager: "pnpm@12.23.0",
			dependencies: { vite: "^8" },
		});

		await writeJson(join(deps, "vite/package.json"), {
			engines: ["node"],
			peerDependencies: { esbuild: "^0.27.0 || ^0.28.0", react: "^19" },
			peerDependenciesMeta: { esbuild: { optional: true } },
		});

		await symlink(join(deps, "vite"), join(root, "node_modules/vite"));

		const run = () =>
			Effect.runPromise(
				doctorPackages(root, new Set(), "pnpm").pipe(
					Effect.provide(nodeServices),
				),
			);

		await writeJson(join(store, "node_modules/react/package.json"), {
			version: "18.2.0",
		});

		expect(await run()).toMatchObject([
			{
				code: "unverified",
				severity: "warning",
				message: expect.stringContaining("react"),
			},
		]);

		await writeJson(join(deps, "react/package.json"), { version: "19.4.0" });
		expect(await run()).toEqual([]);

		const esbuild = join(deps, "esbuild/package.json");
		await writeJson(esbuild, { version: "0.25.12" });
		expect(await run()).toMatchObject([
			{
				code: "incompatible-peer",
				severity: "warning",
				message: expect.stringContaining("esbuild"),
			},
		]);

		await writeJson(esbuild, { version: "0.28.0" });
		expect(await run()).toEqual([]);

		await writeJson(join(deps, "react/package.json"), { version: "18.2.0" });
		expect(await run()).toMatchObject([
			{ code: "incompatible-peer", severity: "error" },
		]);
	});
});

it("accepts a pnpm prerelease that satisfies the engine and Forge minimum", async () => {
	await withTempDir("doctor-pnpm", async (root) => {
		await writeJson(join(root, "package.json"), {
			packageManager: "pnpm@11.0.0-rc.1",
			engines: { pnpm: ">=10" },
		});

		const findings = await Effect.runPromise(
			doctorPackages(root, new Set(), "pnpm").pipe(
				Effect.provide(nodeServices),
			),
		);

		expect(findings).toEqual([]);
	});
});
