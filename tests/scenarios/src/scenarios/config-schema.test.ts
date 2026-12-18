import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createConfigJsonSchema } from "@ryuugg/generators";
import { JsonSchema } from "effect";
import { describe, expect, it } from "vitest";
import { normalizedProject } from "../byte-identity";
import {
	configSchemaIssue,
	runForge,
	withScenarioWorkspace,
	writeJson,
} from "../utils/harness";

async function readmeConfigExamples(): Promise<ReadonlyArray<unknown>> {
	const readme = await readFile(
		new URL("../../../../README.md", import.meta.url),
		"utf-8",
	);

	const section = readme.split("### Non-interactive\n")[1]?.split("\n## ")[0];
	return Array.from(
		section?.matchAll(/```json\n([\s\S]*?)```/g) ?? [],
		(match) => JSON.parse(match[1] ?? ""),
	);
}

describe("forge schema", () => {
	it("prints the create config as a closed draft 2020-12 JSON Schema", async () => {
		await withScenarioWorkspace("config-schema-print", async (workspace) => {
			const { stdout } = await runForge(workspace.workspaceRoot, ["schema"]);
			const printed: unknown = JSON.parse(stdout);

			expect(printed).toEqual(createConfigJsonSchema());
			expect(printed).toMatchObject({
				$schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
				type: "object",
				additionalProperties: false,
				properties: {
					addons: {
						items: {
							enum: expect.arrayContaining([
								"cloudflare-api",
								"docker-api",
								"expo-eas",
								"fly-api",
								"github-deploy",
								"github-updates",
								"local-services",
								"production-check",
								"railway-api",
								"redis-cache",
								"vercel-web",
							]),
						},
					},
				},
			});
		});
	});

	it("accepts the README examples and refuses an unknown key", async () => {
		const examples = await readmeConfigExamples();

		expect(examples).not.toEqual([]);

		for (const example of examples)
			expect(configSchemaIssue(example)).toBeUndefined();

		expect(configSchemaIssue({ name: "x", linterr: "biome" })).toBeDefined();
	});
});

describe("the canonical default", () => {
	it("creates the same project from a name only config and from --yes", async () => {
		await withScenarioWorkspace("canonical-default", async (workspace) => {
			const root = workspace.workspaceRoot;
			const configPath = join(root, "x.json");
			await writeJson(configPath, { name: "x" });

			await runForge(join(root, "project"), [
				"--config",
				configPath,
				"--no-install",
				"--no-git",
			]);

			await runForge(root, [
				"--name",
				"x",
				"--yes",
				"--no-install",
				"--no-git",
			]);

			const fromConfig = await normalizedProject(join(root, "project", "x"));
			const fromFlags = await normalizedProject(join(root, "x"));
			expect(fromFlags.has(".github/workflows/forge-update.yml")).toBe(false);
			expect([...fromConfig.keys()].toSorted()).toEqual(
				[...fromFlags.keys()].toSorted(),
			);

			for (const [path, content] of fromConfig) {
				const other = fromFlags.get(path)?.toString("utf-8") ?? "";
				if (path.endsWith(".json"))
					expect(JSON.parse(other), path).toEqual(
						JSON.parse(content.toString("utf-8")),
					);
				else expect(other, path).toBe(content.toString("utf-8"));
			}
		});
	});
});
