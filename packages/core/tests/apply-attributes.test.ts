import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, Exit, Layer } from "effect";
import { describe, expect, it } from "vitest";
import type { FileAttribute } from "../src/apply";
import {
	Apply,
	type ApplyPlan,
	ApplyRefused,
	CliVersion,
	type ResolutionPolicy,
	State,
} from "../src/index";
import {
	hashContent,
	readLockfile,
	seedLockfile,
	withTempDir,
	writeText,
} from "./harness";

const cliVersion = Layer.succeed(CliVersion, { version: "test-cli-version" });
const coreLayer = Layer.mergeAll(
	Apply.Default.pipe(Layer.provide(cliVersion)),
	State.Default.pipe(Layer.provide(cliVersion)),
).pipe(Layer.provide(NodeServices.layer));

interface Scenario {
	readonly name: string;
	readonly expected: Partial<Outcome>;
	readonly attribute: FileAttribute;
	readonly conventional: string;
	readonly marked: string;
	readonly run: (
		directory: string,
		path: string,
		attributes: ApplyPlan["attributes"],
	) => Promise<Outcome>;
}

interface Outcome {
	readonly refusals: ReadonlyArray<object | string>;
	readonly content: string | undefined;
	readonly locked: boolean | undefined;
}

const emptyManifest = { config: {}, installs: [], modules: {} };

async function outcome(
	directory: string,
	path: string,
	plan: ApplyPlan,
	resolutionPolicy?: ResolutionPolicy,
): Promise<Outcome> {
	const exit = await Effect.runPromise(
		Effect.exit(
			Apply.applyPlan(directory, plan, { resolutionPolicy }).pipe(
				Effect.provide(coreLayer),
			),
		),
	);

	const refusals = Exit.isFailure(exit)
		? exit.cause.reasons.flatMap(
				(reason): Array<object | string> =>
					reason._tag === "Fail" && reason.error instanceof ApplyRefused
						? (reason.error.preflight.refusals ?? []).map((refusal) => ({
								...refusal,
								path: refusal.path === path ? "<path>" : refusal.path,
							}))
						: [String(reason)],
			)
		: [];

	const content = await readFile(join(directory, path), "utf-8").catch(
		() => undefined,
	);

	const lockfile = await readLockfile(directory).catch(() => undefined);
	return {
		refusals,
		content,
		locked:
			lockfile === undefined
				? undefined
				: Object.values(lockfile.artifacts).some(
						(artifact) => artifact.path === path,
					),
	};
}

async function fileArtifact(path: string, content: string) {
	return {
		definitionIds: ["fixture"],
		hash: await hashContent(content),
		kind: "file" as const,
		path,
	};
}

const scenarios: ReadonlyArray<Scenario> = [
	{
		name: "keeps an existing user owned file and drops it from the lock",
		expected: { refusals: [], locked: false },
		attribute: "user-owned",
		conventional: "apps/web/.env",
		marked: "config/secrets.local",
		run: async (directory, path, attributes) => {
			await writeText(join(directory, path), "SECRET=mine\n");
			const id = `project:file:${path}`;
			return outcome(directory, path, {
				attributes,
				lockfile: {
					artifacts: { [id]: await fileArtifact(path, "SECRET=forge\n") },
				},
				manifest: emptyManifest,
				removals: [],
				writes: [{ artifactId: id, content: "SECRET=forge\n", path }],
			});
		},
	},
	{
		name: "never removes a user owned file",
		expected: { refusals: [] },
		attribute: "user-owned",
		conventional: ".env",
		marked: "config/secrets.local",
		run: async (directory, path, attributes) => {
			await writeText(join(directory, path), "SECRET=mine\n");
			return outcome(directory, path, {
				attributes,
				lockfile: { artifacts: {} },
				manifest: emptyManifest,
				removals: [path],
				writes: [],
			});
		},
	},
	{
		name: "appends missing lines to an unmanaged file",
		expected: { refusals: [], content: "*.png binary\n\n* text=auto\n" },
		attribute: "appends-when-unmanaged",
		conventional: ".gitattributes",
		marked: "config/attrs",
		run: async (directory, path, attributes) => {
			const incoming = "* text=auto\n";
			const hash = await hashContent(incoming);
			await writeText(join(directory, path), "*.png binary\n");
			return outcome(directory, path, {
				attributes,
				lockfile: {
					artifacts: {
						"project:surface:fixture": {
							base: { hash, mergeKind: "lines" },
							definitionIds: ["fixture"],
							hash,
							kind: "surface",
							path,
						},
					},
				},
				manifest: emptyManifest,
				removals: [],
				writes: [
					{ artifactId: "project:surface:fixture", content: incoming, path },
				],
			});
		},
	},
	{
		name: "refuses to adopt an unmanaged module marker",
		expected: { content: '{"id":"user"}\n' },
		attribute: "module-marker",
		conventional: "apps/web/forge.json",
		marked: "apps/web/module.json",
		run: async (directory, path, attributes) => {
			const content = '{"id":"web"}\n';
			const id =
				attributes === undefined
					? `module:web:file:${path}`
					: `project:file:${path}`;

			await writeText(join(directory, path), '{"id":"user"}\n');
			return outcome(
				directory,
				path,
				{
					attributes,
					lockfile: { artifacts: { [id]: await fileArtifact(path, content) } },
					manifest: {
						...emptyManifest,
						modules: { web: { definitionIds: [], root: "apps/web" } },
					},
					removals: [],
					writes: [{ artifactId: id, content, path }],
				},
				"user",
			);
		},
	},
	{
		name: "removes an edited module marker with its removed root",
		expected: { refusals: [], content: undefined },
		attribute: "module-marker",
		conventional: "apps/web/forge.json",
		marked: "apps/web/module.json",
		run: async (directory, path, attributes) => {
			await writeText(join(directory, path), '{"id":"edited"}\n');
			await Effect.runPromise(
				seedLockfile(directory, {
					artifacts: {
						[`project:file:${path}`]: await fileArtifact(
							path,
							'{"id":"web"}\n',
						),
					},
				}).pipe(Effect.provide(coreLayer)),
			);

			return outcome(directory, path, {
				attributes,
				lockfile: { artifacts: {} },
				manifest: emptyManifest,
				removals: [path],
				removedRoots: ["apps/web"],
				writes: [],
			});
		},
	},
];

describe("file attributes", () => {
	it.each(scenarios)("$attribute $name", async (scenario) => {
		const run = (path: string, attributes?: ApplyPlan["attributes"]) =>
			withTempDir("apply-attribute", (directory) =>
				scenario.run(directory, path, attributes),
			);

		const conventional = await run(scenario.conventional);
		const marked = await run(scenario.marked, {
			[scenario.marked]: scenario.attribute,
		});

		const unmarked = await run(scenario.marked);
		expect(conventional).toMatchObject(scenario.expected);
		expect(marked).toEqual(conventional);
		expect(unmarked).not.toEqual(marked);
	});

	it("keeps an existing .env that a module marker id points at", async () => {
		await withTempDir("apply-attribute-env-marker", async (directory) => {
			const path = "apps/web/.env";
			const id = "module:web:file:apps/web/forge.json";
			await writeText(join(directory, path), "SECRET=local\n");

			const result = await outcome(
				directory,
				path,
				{
					lockfile: { artifacts: {} },
					manifest: {
						...emptyManifest,
						modules: { web: { definitionIds: [], root: "apps/web" } },
					},
					removals: [],
					writes: [{ artifactId: id, content: '{"id":"web"}\n', path }],
				},
				"forge",
			);

			expect(result.content).toBe("SECRET=local\n");
		});
	});
});
