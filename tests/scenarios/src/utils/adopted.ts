import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	createProject,
	readJson,
	repoRoot,
	type ScenarioProject,
} from "./harness";

const adoptedFixtureRoot = join(
	repoRoot,
	"packages/core/tests/fixtures/adopted",
);

const markerRoots = ["apps/web", "packages/ui", "sites/admin"];
export async function createAdoptedProject(workspace: ScenarioProject) {
	await createProject(workspace, {
		packageManager: "pnpm",
		style: "tailwind",
		web: "nextjs",
		webApps: [{ name: "admin", framework: "nextjs" }],
	});

	const projectRoot = workspace.projectRoot;
	const adoptedRoot = join(projectRoot, "sites/admin");
	await mkdir(join(projectRoot, "sites"));
	await rename(join(projectRoot, "apps/admin"), adoptedRoot);

	const packagePath = join(adoptedRoot, "package.json");
	const appPackage = await readJson<Record<string, unknown>>(packagePath);
	await writeFile(
		packagePath,
		JSON.stringify({ ...appPackage, name: "legacy-console" }),
	);

	const workspacePath = join(projectRoot, "pnpm-workspace.yaml");
	const workspaceConfig = await readFile(workspacePath, "utf-8");
	await writeFile(
		workspacePath,
		workspaceConfig.replace("packages:\n", "packages:\n  - 'sites/*'\n"),
	);

	await rm(join(projectRoot, ".forge"), { recursive: true });
	await cp(join(adoptedFixtureRoot, ".forge"), join(projectRoot, ".forge"), {
		recursive: true,
	});

	for (const root of markerRoots)
		await cp(
			join(adoptedFixtureRoot, root, "forge.json"),
			join(projectRoot, root, "forge.json"),
		);

	return { adoptedRoot, packagePath, workspacePath };
}
