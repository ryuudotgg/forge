import { accessSync, constants } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { TestProject } from "vitest/node";
import {
	isSnapshotMode,
	type PackageManagerId,
	shimScript,
} from "./install-snapshot";

declare module "vitest" {
	export interface ProvidedContext {
		xdgCacheHome: string;
		portLockDir: string;
		installSnapshot: InstallSnapshotContext | null;
	}
}

export interface InstallSnapshotContext {
	readonly mode: string;
	readonly bin: string;
	readonly root: string;
	readonly state: string;
	readonly out: string;
}

const packageManagers: ReadonlyArray<PackageManagerId> = [
	"pnpm",
	"npm",
	"yarn",
	"bun",
];

function executableOnPath(name: string) {
	for (const directory of (process.env.PATH ?? "").split(delimiter)) {
		const candidate = join(directory, name);
		try {
			accessSync(candidate, constants.X_OK);
			return candidate;
		} catch {}
	}

	return undefined;
}

async function installSnapshotContext(
	scratch: string,
): Promise<InstallSnapshotContext | null> {
	const mode = process.env.FORGE_SMOKE_SNAPSHOT;
	if (!mode) return null;

	if (!isSnapshotMode(mode))
		throw new Error(`Unknown Install Snapshot Mode: ${mode}`);

	const bin = join(scratch, "bin");
	await mkdir(bin, { recursive: true });

	for (const pm of packageManagers) {
		const binary = executableOnPath(pm);
		if (!binary) continue;

		const shim = join(bin, pm);
		await writeFile(shim, shimScript(pm, binary));
		await chmod(shim, 0o755);
	}

	const outName = process.env.FORGE_SMOKE_SNAPSHOT_OUT || "install-snapshot";
	if (!/^[a-z-]+$/.test(outName))
		throw new Error(`Unsafe Install Snapshot Output: ${outName}`);

	const out = resolve(".cache", outName);
	await rm(out, { force: true, recursive: true });

	return {
		mode,
		bin,
		root: resolve(import.meta.dirname, "../../snapshots"),
		state: join(scratch, "state"),
		out,
	};
}

export default async function globalSetup(project: TestProject) {
	const root = await mkdtemp(join(tmpdir(), "forge-scenarios-xdg-"));

	const portLockDir = await mkdtemp(join(tmpdir(), "forge-scenarios-locks-"));

	const shimRoot = await mkdtemp(join(tmpdir(), "forge-scenarios-shims-"));

	project.provide("xdgCacheHome", root);
	project.provide("portLockDir", portLockDir);
	project.provide("installSnapshot", await installSnapshotContext(shimRoot));

	return async () => {
		await rm(root, { force: true, recursive: true });
		await rm(portLockDir, { force: true, recursive: true });
		await rm(shimRoot, { force: true, recursive: true });
	};
}
