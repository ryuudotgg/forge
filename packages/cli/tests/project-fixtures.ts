import { createHash } from "node:crypto";
import { cpSync } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	Apply,
	type Lockfile,
	LockfileSchema,
	type Manifest,
	ManifestSchema,
	Planner,
} from "@ryuugg/core";
import {
	type ForgeConfig,
	loadDefinitionRegistry,
	withWebAppPorts,
} from "@ryuugg/generators";
import { Effect, Schema } from "effect";
import { runCliEffectValue } from "../src/runtime";
import { inDirectory } from "./discovery-fixtures";
import { writeJson } from "./lifecycle-fixtures";

const commandVersions = { node: "22.11.0", pnpm: "10.12.1" };
const decodeManifest = Schema.decodeUnknownSync(ManifestSchema);
const encodeManifest = Schema.encodeSync(ManifestSchema);

const lockfileJson = Schema.fromJsonString(LockfileSchema);
const decodeLockfile = Schema.decodeUnknownSync(lockfileJson);
const encodeLockfile = Schema.encodeSync(lockfileJson);

const decodeMarker = Schema.decodeUnknownSync(
	Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const decodeMarkerId = Schema.decodeUnknownSync(
	Schema.fromJsonString(Schema.Struct({ id: Schema.String })),
);

async function generate(directory: string, config: ForgeConfig) {
	const plan = await runCliEffectValue(
		Effect.gen(function* () {
			const planner = yield* Planner;
			return yield* planner.planCreate(
				directory,
				withWebAppPorts(config),
				loadDefinitionRegistry().registry,
				commandVersions,
			);
		}),
	);

	await runCliEffectValue(
		Apply.applyPlan(
			directory,
			{
				lockfile: plan.lockfile,
				manifest: plan.manifest,
				removals: plan.removals,
				writes: plan.writes.map((write) => ({
					artifactId: write.artifactId,
					content: write.content,
					path: write.path,
				})),
			},
			{ command: ["create"] },
		),
	);
}

export function generatedProjects(name: string) {
	let base: Promise<string> | undefined;
	const templates = new Map<string, Promise<string>>();
	let copies = 0;

	const directory = () => {
		base ??= mkdtemp(join(tmpdir(), `forge-${name}-`));
		return base;
	};

	const template = (config: ForgeConfig) => {
		const key = JSON.stringify(config);

		let path = templates.get(key);
		if (path === undefined) {
			const name = `template-${templates.size}`;
			path = directory().then(async (root) => {
				const target = join(root, name);
				await generate(target, config);
				return target;
			});

			templates.set(key, path);
		}

		return path;
	};

	async function inProject<T>(
		config: ForgeConfig,
		run: (projectRoot: string) => Promise<T>,
	): Promise<T> {
		const source = await template(config);
		const projectRoot = join(await directory(), `project-${copies++}`);
		cpSync(source, projectRoot, { recursive: true });
		return inDirectory(projectRoot, () => run(projectRoot));
	}

	async function cleanup() {
		if (base !== undefined)
			await rm(await base, { force: true, recursive: true });
	}

	return { cleanup, inProject };
}

export async function readManifest(projectRoot: string): Promise<Manifest> {
	return decodeManifest(
		JSON.parse(
			await readFile(join(projectRoot, ".forge/manifest.json"), "utf-8"),
		),
	);
}

export async function editManifest(
	projectRoot: string,
	edit: (manifest: Manifest) => Manifest,
) {
	await writeJson(
		join(projectRoot, ".forge/manifest.json"),
		encodeManifest(edit(await readManifest(projectRoot))),
	);
}

type LockfileArtifact = Lockfile["artifacts"][string];

export async function editLockfile(
	projectRoot: string,
	edit: (
		id: string,
		artifact: LockfileArtifact,
	) => readonly [string, LockfileArtifact],
) {
	const lockPath = join(projectRoot, ".forge/lock.json");
	const lockfile = decodeLockfile(await readFile(lockPath, "utf-8"));
	await writeFile(
		lockPath,
		encodeLockfile({
			...lockfile,
			artifacts: Object.fromEntries(
				Object.entries(lockfile.artifacts).map(([id, artifact]) =>
					edit(id, artifact),
				),
			),
		}),
	);
}

export async function moduleIdAt(projectRoot: string, root: string) {
	return decodeMarkerId(
		await readFile(join(projectRoot, root, "forge.json"), "utf-8"),
	).id;
}

export async function rewriteManagedFile(
	projectRoot: string,
	path: string,
	edit: (
		content: Readonly<Record<string, unknown>>,
	) => Readonly<Record<string, unknown>>,
) {
	const content = `${JSON.stringify(
		edit(decodeMarker(await readFile(join(projectRoot, path), "utf-8"))),
		null,
		"\t",
	)}\n`;

	const hash = createHash("sha256").update(content).digest("hex");

	await writeFile(join(projectRoot, path), content);
	await editLockfile(projectRoot, (id, artifact) => [
		id,
		artifact.path === path ? { ...artifact, hash } : artifact,
	]);
}

export function forgeState(projectRoot: string) {
	return Promise.all(
		["manifest.json", "lock.json"].map((file) =>
			readFile(join(projectRoot, ".forge", file), "utf-8"),
		),
	);
}

export async function moveApp(
	projectRoot: string,
	from: string,
	to: string,
	packageName?: string,
) {
	await mkdir(dirname(join(projectRoot, to)), { recursive: true });
	await rename(join(projectRoot, from), join(projectRoot, to));
	if (packageName === undefined) return;

	const packagePath = join(projectRoot, to, "package.json");
	await writeFile(
		packagePath,
		`${JSON.stringify(
			{
				...decodeMarker(await readFile(packagePath, "utf-8")),
				name: packageName,
			},
			null,
			"\t",
		)}\n`,
	);
}

export async function knownAt(
	projectRoot: string,
	moduleId: string,
	from: string,
	to: string,
	recorded: boolean,
) {
	await editLockfile(projectRoot, (id, artifact) => {
		if (!artifact.path.startsWith(`${from}/`)) return [id, artifact];

		const path = `${to}${artifact.path.slice(from.length)}`;
		return [
			id.endsWith(`:file:${artifact.path}`)
				? `${id.slice(0, id.length - artifact.path.length)}${path}`
				: id,
			{ ...artifact, path },
		];
	});

	await editManifest(projectRoot, (manifest) => {
		const { [moduleId]: record, ...records } = manifest.modules;
		return {
			...manifest,
			modules:
				recorded && record !== undefined
					? { ...records, [moduleId]: { ...record, root: to } }
					: records,
		};
	});
}

export async function deleteApp(projectRoot: string, root: string) {
	await rm(join(projectRoot, root), { force: true, recursive: true });
}

export async function targetsOf(projectRoot: string, definitionId: string) {
	const { installs } = await readManifest(projectRoot);
	return installs.find((install) => install.definitionId === definitionId)
		?.targets;
}
