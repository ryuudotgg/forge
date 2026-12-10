import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LockfileSchema } from "@ryuugg/core";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	addAddon,
	createProject,
	readJson,
	readLockfile,
	removeAddon,
	updateProject,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

const minimal = { name: "tiny", slug: "tiny", web: "nextjs" };

const reference = {
	web: "tanstack-router",
	webName: "app",
	backend: "hono",
	rpc: "orpc",
	orm: "drizzle",
	database: "postgresql",
	authentication: "better-auth",
	authMethods: ["passkey", "email-otp"],
	authPlugins: ["organization"],
	emailProvider: "resend",
	style: "tailwind",
	linter: "oxc",
	addons: ["vitest", "github-ci", "lefthook", "commitlint"],
};

function catalogNames(yaml: string): ReadonlyArray<string> {
	const names: string[] = [];

	let block: string | undefined;
	for (const line of yaml.split("\n"))
		if (/^\S/.test(line)) block = line;
		else if (block === "catalog:" && /^ {2}[^ #]/.test(line))
			names.push(line.trim().replace(/^"?([^":]+)"?:.*$/, "$1"));

	return names;
}

async function readWorkspace(projectRoot: string) {
	return await readFile(join(projectRoot, "pnpm-workspace.yaml"), "utf-8");
}

async function adoptForgeRender(projectRoot: string, content: string) {
	const hash = createHash("sha256").update(content).digest("hex");
	const artifactId = "project:file:pnpm-workspace.yaml";
	const lockfile = await readLockfile(projectRoot);
	const artifact = lockfile.artifacts[artifactId];
	if (artifact?.base === undefined)
		throw new Error("Missing Workspace Artifact: pnpm-workspace.yaml");

	await writeFile(join(projectRoot, "pnpm-workspace.yaml"), content);
	await writeFile(join(projectRoot, ".forge", "bases", hash), content);
	await writeJson(
		join(projectRoot, ".forge", "lock.json"),
		Schema.encodeSync(LockfileSchema)({
			artifacts: {
				...lockfile.artifacts,
				[artifactId]: { ...artifact, base: { ...artifact.base, hash }, hash },
			},
		}),
	);
}

describe("catalog", () => {
	it("brings Vitest's catalog entries with it and takes them away again", async () => {
		await withScenarioWorkspace("catalog-add-remove", async (workspace) => {
			await createProject(workspace, minimal);

			const created = await readWorkspace(workspace.projectRoot);
			expect(catalogNames(created)).not.toContain("vitest");

			await addAddon(workspace.projectRoot, "vitest");

			const added = await readWorkspace(workspace.projectRoot);
			expect(catalogNames(added)).toContain("vitest");
			expect(added).toContain("allowBuilds:\n  esbuild: true\n");

			await writeFile(
				join(workspace.projectRoot, "pnpm-workspace.yaml"),
				added.replace("  dotenv-cli:", "  left-pad: ^1.3.0\n  dotenv-cli:"),
			);

			await removeAddon(workspace.projectRoot, "vitest");

			const removed = await readWorkspace(workspace.projectRoot);
			expect(catalogNames(removed)).not.toContain("vitest");
			expect(catalogNames(removed)).toContain("left-pad");
			expect(removed).not.toContain("allowBuilds:");
			expect([...catalogNames(removed)].sort()).toEqual(
				[...catalogNames(created), "left-pad"].sort(),
			);
		});
	}, 240_000);

	it("drops unreferenced Forge entries from a main era project and keeps a user reference", async () => {
		await withScenarioWorkspace(
			"catalog-update-baseline",
			async (workspace) => {
				await createProject(workspace, reference);

				const baseline = await readFile(
					new URL(
						"../fixtures/main-reference-pnpm-workspace.yaml",
						import.meta.url,
					),
					"utf-8",
				);

				await adoptForgeRender(workspace.projectRoot, baseline);

				const shared = join(workspace.projectRoot, "packages", "shared");
				await mkdir(shared, { recursive: true });
				await writeJson(join(shared, "package.json"), {
					name: "@acme/shared",
					private: true,
					dependencies: { superjson: "catalog:" },
				});

				await updateProject(workspace.projectRoot);

				const before = catalogNames(baseline);
				const after = catalogNames(await readWorkspace(workspace.projectRoot));

				expect(before).toHaveLength(104);
				expect(after).toContain("superjson");
				expect(after).toHaveLength(52);
				expect(before.filter((name) => !after.includes(name))).toHaveLength(52);
				expect(after.every((name) => before.includes(name))).toBe(true);
			},
		);
	}, 240_000);

	it("moves a flat project to scoped catalogs and keeps the default entry a user package needs", async () => {
		await withScenarioWorkspace("catalog-scoped-switch", async (workspace) => {
			await createProject(workspace, minimal);

			const shared = join(workspace.projectRoot, "packages", "shared");
			await mkdir(shared, { recursive: true });
			await writeJson(join(shared, "package.json"), {
				name: "@tiny/shared",
				private: true,
				dependencies: { zod: "catalog:" },
			});

			const manifestPath = join(
				workspace.projectRoot,
				".forge",
				"manifest.json",
			);

			const manifest = await readJson<{ config: Record<string, unknown> }>(
				manifestPath,
			);

			await writeJson(manifestPath, {
				...manifest,
				config: { ...manifest.config, catalogs: "scoped" },
			});

			await updateProject(workspace.projectRoot);

			const yaml = await readWorkspace(workspace.projectRoot);
			const web = await readJson<{ dependencies: Record<string, string> }>(
				join(workspace.projectRoot, "apps", "web", "package.json"),
			);

			expect(catalogNames(yaml)).toEqual(["zod"]);
			expect(yaml).toContain("\ncatalogs:\n  framework:\n    next: ");
			expect(web.dependencies.next).toBe("catalog:framework");
			expect(web.dependencies.zod).toBe("catalog:validation");
		});
	}, 240_000);
});
