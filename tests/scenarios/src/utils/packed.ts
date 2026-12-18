import { realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { expect } from "vitest";
import {
	expectRun,
	forgeEnvironment,
	repoRoot,
	runCommand,
	type ScenarioProject,
	writeJson,
} from "./harness";

export interface PackedManifest {
	readonly name: string;
	readonly version: string;
	readonly bin?: string | Readonly<Record<string, string>>;
	readonly engines?: Readonly<Record<string, string>>;
	readonly os?: readonly string[];
	readonly dependencies?: Readonly<Record<string, string>>;
	readonly devDependencies?: Readonly<Record<string, string>>;
	readonly peerDependencies?: Readonly<Record<string, string>>;
	readonly optionalDependencies?: Readonly<Record<string, string>>;
}

export interface PackedPackage {
	readonly tarballPath: string;
	readonly manifest: PackedManifest;
	readonly entries: ReadonlyArray<string>;
}

async function readPackedManifest(
	tarballPath: string,
	cwd: string,
): Promise<PackedManifest> {
	const result = await runCommand(
		"tar",
		["-xOzf", tarballPath, "package/package.json"],
		{ cwd },
	);

	expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);

	return JSON.parse(result.stdout);
}

export async function packPackage(
	dir: string,
	workspaceRoot: string,
): Promise<PackedPackage> {
	const tarballPath = join(workspaceRoot, `${dir}.tgz`);
	const result = await runCommand(
		"pnpm",
		["pack", "--out", tarballPath, "--silent"],
		{ cwd: join(repoRoot, "packages", dir) },
	);

	expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);

	const manifest = await readPackedManifest(tarballPath, workspaceRoot);
	const listing = await runCommand("tar", ["-tzf", tarballPath], {
		cwd: workspaceRoot,
	});

	expect(listing.exitCode, `${listing.stdout}\n${listing.stderr}`).toBe(0);

	return { tarballPath, manifest, entries: listing.stdout.trim().split("\n") };
}

export async function packedCli(workspace: ScenarioProject) {
	const { workspaceRoot } = workspace;
	const { tarballPath } = await packPackage("cli", workspaceRoot);
	await expectRun(workspace, "tar", ["-xzf", tarballPath, "-C", workspaceRoot]);
	return { cliPath: join(workspaceRoot, "package/dist/index.mjs") };
}

export async function installPackedForge(
	forge: PackedPackage,
	workspaceRoot: string,
): Promise<string> {
	const installRoot = join(workspaceRoot, "install");
	await writeJson(join(installRoot, "package.json"), {
		name: "forge-tarball-smoke",
		private: true,
	});

	const install = await runCommand(
		"pnpm",
		["add", `file:${forge.tarballPath}`],
		{
			cwd: installRoot,
			env: forgeEnvironment(workspaceRoot),
		},
	);

	expect(install.exitCode, `${install.stdout}\n${install.stderr}`).toBe(0);

	const installedForgeRoot = await realpath(
		join(installRoot, "node_modules", "@ryuugg", "forge"),
	);

	const realInstallRoot = await realpath(installRoot);
	expect(
		installedForgeRoot.startsWith(`${realInstallRoot}${sep}`),
		`${installedForgeRoot} must resolve inside the scratch install`,
	).toBe(true);

	const bin =
		typeof forge.manifest.bin === "string"
			? forge.manifest.bin
			: forge.manifest.bin?.forge;

	if (bin === undefined)
		throw new Error(`Missing Forge Bin: ${JSON.stringify(forge.manifest.bin)}`);

	return join(installedForgeRoot, bin);
}
