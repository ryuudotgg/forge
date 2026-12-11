import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "../../..");
const consumerRoots = [
	"packages/generators/src",
	"packages/cli/src",
	"tests/scenarios/src",
	"tests/scenarios/scripts",
];

const consumerTestRoots = ["packages/cli/tests", "packages/generators/tests"];

const namedByGeneratorDeclarations = [
	"ManagedDependenciesSurfaceContribution",
	"ManagedLinesSurfaceContribution",
	"ManagedScriptsSurfaceContribution",
	"ModuleDestination",
	"ModuleTarget",
	"PlannedFile",
	"ProjectTarget",
	"RecipeDefinition",
	"SharedAssetDefinition",
	"SlotAssetDefinition",
	"SourceRootDestination",
	"SpanMarker",
	"StarterGroup",
	"TokenMarker",
	"VariantAssetDefinition",
];

const builtByConsumerTests = [
	"CommandProbeError",
	"GITIGNORED_MODULE_DIRS",
	"GitError",
	"Renderer",
	"SubprocessError",
	"mergeJson",
];

function specifiers(list: string) {
	return list
		.split(",")
		.map((entry) => entry.trim().replace(/^type\s+/, ""))
		.filter((entry) => entry.length > 0)
		.map((entry) => entry.split(/\s+as\s+/));
}

function entryExports() {
	const entry = readFileSync(join(repoRoot, "packages/core/src/index.ts"), {
		encoding: "utf-8",
	});

	const statements = entry.match(/^export\b/gm) ?? [];
	const reexports = [
		...entry.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}\s+from/gm),
	];

	if (statements.length !== reexports.length)
		throw new Error("Unreadable Core Entry: export only named re-exports");

	return new Set(
		reexports.flatMap((match) =>
			specifiers(match[1] ?? "").map((names) => names.at(-1) ?? ""),
		),
	);
}

function withoutComments(source: string) {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function importsFrom(roots: ReadonlyArray<string>) {
	const imported = new Set<string>();
	for (const root of roots)
		for (const file of readdirSync(join(repoRoot, root), { recursive: true })) {
			if (typeof file !== "string" || !/\.(?:ts|tsx|mts)$/.test(file)) continue;

			const source = withoutComments(
				readFileSync(join(repoRoot, root, file), "utf-8"),
			);

			if (/\*\s+as\s+\w+\s+from\s+["']@ryuugg\/core["']/.test(source))
				throw new Error(`Namespace Import Of Core: ${root}/${file}`);

			for (const match of source.matchAll(
				/(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']@ryuugg\/core["']/g,
			))
				for (const [name = ""] of specifiers(match[1] ?? ""))
					imported.add(name);
		}

	return imported;
}

describe("core entry", () => {
	it("exports only names the generators, the CLI and the scenarios import", () => {
		const exported = entryExports();
		const imported = importsFrom(consumerRoots);
		const importedByTests = importsFrom(consumerTestRoots);
		const allowed = new Set([
			...namedByGeneratorDeclarations,
			...builtByConsumerTests,
		]);

		const unused = [...exported].filter(
			(name) => !imported.has(name) && !allowed.has(name),
		);

		const staleAllowances = [...allowed].filter(
			(name) => !exported.has(name) || imported.has(name),
		);

		const unbuiltSeams = builtByConsumerTests.filter(
			(name) => !importedByTests.has(name),
		);

		expect(unused).toEqual([]);
		expect(staleAllowances).toEqual([]);
		expect(unbuiltSeams).toEqual([]);
	});
});
