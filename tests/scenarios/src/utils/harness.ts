import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	access,
	appendFile,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { LockfileSchema, ManifestSchema } from "@ryuugg/core";
import { createConfigJsonSchema, noneInput } from "@ryuugg/generators";
import { JsonSchema, Result, Schema, SchemaRepresentation } from "effect";
import { expect, inject } from "vitest";
import { caseKeyOf } from "./install-snapshot";

const turboCacheSummaryPattern = /^\s*Cached:\s+(\d+ cached, \d+ total)/m;

export const repoRoot = join(import.meta.dirname, "../../../..");

export const forgeCliPath = join(
	repoRoot,
	"packages",
	"cli",
	"dist",
	"index.mjs",
);

export interface ForgeCommandResult {
	readonly exitCode: number;
	readonly stderr: string;
	readonly stdout: string;
}

export interface ScenarioProject {
	readonly projectRoot: string;
	readonly workspaceRoot: string;
}

function reportTurboCache(
	workspace: ScenarioProject,
	script: "build" | "typecheck",
	result: ForgeCommandResult,
) {
	const stdout = stripVTControlCharacters(result.stdout);
	const summary =
		stdout.match(turboCacheSummaryPattern)?.[1] ?? "no cache summary";

	const project =
		expect.getState().currentTestName ?? basename(workspace.workspaceRoot);

	console.log(`turbo ${script}: ${summary} (${project})`);
}

function installSnapshotEnvironment(): NodeJS.ProcessEnv {
	const snapshot = inject("installSnapshot");
	if (!snapshot) return {};

	const { currentTestName, testPath } = expect.getState();
	if (!currentTestName || !testPath)
		throw new Error("Install Outside Smoke Case: no current test");

	return {
		FORGE_SMOKE_CASE: caseKeyOf(testPath, currentTestName),
		FORGE_SMOKE_SNAPSHOT: snapshot.mode,
		FORGE_SMOKE_SNAPSHOT_OUT: snapshot.out,
		FORGE_SMOKE_SNAPSHOT_ROOT: snapshot.root,
		FORGE_SMOKE_SNAPSHOT_STATE: snapshot.state,
		PATH: `${snapshot.bin}${delimiter}${process.env.PATH ?? ""}`,
	};
}

export function forgeEnvironment(workspaceRoot: string): NodeJS.ProcessEnv {
	return {
		...installSnapshotEnvironment(),
		COREPACK_HOME:
			process.env.COREPACK_HOME ??
			join(homedir(), ".cache", "node", "corepack"),
		FORGE_CACHE_DIR: join(workspaceRoot, ".cache", "forge"),
		XDG_CACHE_HOME: inject("xdgCacheHome"),
		pnpm_config_prefer_offline: "true",
		// Yarn defaults to immutable installs when CI is set, but scenario
		// installs create the lockfile for freshly scaffolded projects.
		YARN_ENABLE_IMMUTABLE_INSTALLS: "0",
	};
}

export async function withScenarioWorkspace<T>(
	name: string,
	run: (workspace: ScenarioProject) => Promise<T>,
) {
	const workspaceRoot = await mkdtemp(
		join(tmpdir(), `forge-scenarios-${name}-`),
	);

	const projectRoot = join(workspaceRoot, "project");
	try {
		await mkdir(projectRoot, { recursive: true });
		return await run({ projectRoot, workspaceRoot });
	} finally {
		const startedAt = Date.now();
		await rm(workspaceRoot, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 200,
		});

		await recordCommandTiming("teardown", [], startedAt);
	}
}

export async function writeJson(path: string, value: unknown) {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, `${JSON.stringify(value, null, "\t")}\n`, "utf-8");
}

export async function readJson<T>(path: string): Promise<T> {
	return JSON.parse(await readFile(path, "utf-8")) as T;
}

export async function readManifest(projectRoot: string) {
	return Schema.decodeUnknownSync(ManifestSchema)(
		await readJson<unknown>(join(projectRoot, ".forge/manifest.json")),
	);
}

export async function readLockfile(projectRoot: string) {
	return Schema.decodeUnknownSync(LockfileSchema)(
		await readJson<unknown>(join(projectRoot, ".forge/lock.json")),
	);
}

export async function pathExists(path: string) {
	try {
		await access(path);
		return true;
	} catch {
		return false;
	}
}

export async function projectTree(projectRoot: string) {
	const entries = await readdir(projectRoot, {
		recursive: true,
		withFileTypes: true,
	});

	const tree: Record<string, string> = {};
	for (const entry of entries) {
		const path = relative(projectRoot, join(entry.parentPath, entry.name));
		const [top] = path.split("/");
		if (top === ".git" || path.split("/").includes("node_modules")) continue;

		tree[path] = entry.isFile()
			? createHash("sha256")
					.update(await readFile(join(projectRoot, path)))
					.digest("hex")
			: "directory";
	}

	return tree;
}

export async function runCommand(
	command: string,
	args: ReadonlyArray<string>,
	options: {
		readonly cwd: string;
		readonly env?: NodeJS.ProcessEnv;
		readonly input?: string;
	},
): Promise<ForgeCommandResult> {
	const startedAt = Date.now();

	const result = await new Promise<ForgeCommandResult>(
		(resolvePromise, rejectPromise) => {
			const child = spawn(command, args, {
				cwd: options.cwd,
				env: { ...process.env, ...options.env },
			});

			let stdout = "";
			let stderr = "";

			child.stdout.on("data", (chunk: Buffer | string) => {
				stdout += chunk.toString();
			});

			child.stderr.on("data", (chunk: Buffer | string) => {
				stderr += chunk.toString();
			});

			child.on("error", (error) => {
				rejectPromise(error);
			});

			child.on("close", (code) => {
				resolvePromise({
					exitCode: code ?? 1,
					stderr,
					stdout,
				});
			});

			if (options.input) child.stdin.write(options.input);
			child.stdin.end();
		},
	);

	await recordCommandTiming(command, args, startedAt);

	return result;
}

async function recordCommandTiming(
	command: string,
	args: ReadonlyArray<string>,
	startedAt: number,
) {
	const path = process.env.FORGE_SMOKE_TIMINGS;
	if (!path) return;

	const timing = {
		args,
		case: expect.getState().currentTestName ?? "",
		command: basename(command),
		durationMs: Date.now() - startedAt,
		startedAt,
	};

	await mkdir(dirname(path), { recursive: true });
	await appendFile(path, `${JSON.stringify(timing)}\n`);
}

export async function tryRunForge(
	cwd: string,
	args: ReadonlyArray<string>,
	options?: {
		readonly cliPath?: string;
		readonly env?: NodeJS.ProcessEnv;
		readonly input?: string;
		readonly workspaceRoot?: string;
	},
) {
	return await runCommand(
		process.execPath,
		[
			...(args.some(
				(arg) => arg === "--env-file" || arg.startsWith("--env-file="),
			)
				? ["--"]
				: []),
			options?.cliPath ?? forgeCliPath,
			...args,
		],
		{
			cwd,
			env: {
				CI: "true",
				FORCE_COLOR: "0",
				NODE_COMPILE_CACHE: join(inject("xdgCacheHome"), "node-compile"),
				...(options?.workspaceRoot
					? forgeEnvironment(options.workspaceRoot)
					: {}),
				...options?.env,
			},
			input: options?.input,
		},
	);
}

export async function runForge(
	cwd: string,
	args: ReadonlyArray<string>,
	options?: {
		readonly cliPath?: string;
		readonly env?: NodeJS.ProcessEnv;
		readonly input?: string;
		readonly workspaceRoot?: string;
	},
) {
	const result = await tryRunForge(cwd, args, options);
	if (result.exitCode !== 0)
		throw new Error(
			`forge ${args.join(" ")} failed with code ${result.exitCode}\n${result.stdout}\n${result.stderr}`,
		);

	return result;
}

const configSchemaValidator = Schema.make<Schema.Codec<unknown>>(
	SchemaRepresentation.fromJsonSchemaDocument(
		JsonSchema.fromSchemaDraft2020_12(createConfigJsonSchema()),
		{ patterns: "apply" },
	).ast,
);

export function configSchemaIssue(config: unknown): string | undefined {
	const result = Schema.decodeUnknownResult(configSchemaValidator)(config, {
		onExcessProperty: "error",
	});

	return Result.isFailure(result) ? String(result.failure) : undefined;
}

function definedEntries(
	config: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(config).filter(([, value]) => value !== undefined),
	);
}

const generatorFallbackDatabase = "postgresql";
export function withExplicitNones(
	config: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const given = definedEntries(config);
	const { database: _databaseNone, ...nones } = noneInput();

	if (given.orm === undefined || given.database !== undefined)
		return { ...noneInput(), ...given };

	return given.backend === undefined
		? { ...nones, ...given }
		: { ...nones, database: generatorFallbackDatabase, ...given };
}

export async function createCanonicalProject(workspace: ScenarioProject) {
	const configPath = join(workspace.workspaceRoot, "forge.config.json");
	await writeJson(configPath, { name: "x", path: "./project" });

	return await runForge(
		workspace.workspaceRoot,
		["create", "--config", configPath, "--no-install", "--no-git"],
		{ workspaceRoot: workspace.workspaceRoot },
	);
}

export function scenarioConfig(
	config: Record<string, unknown>,
	baseline = false,
) {
	const given = definedEntries({
		name: "acme",
		path: "./project",
		platforms: ["web"],
		runtime: "Node.js",
		slug: "acme",
		...config,
	});

	if (baseline) return { given, createConfig: given };

	const createConfig = withExplicitNones(given);
	const issue = configSchemaIssue(createConfig);
	if (issue !== undefined) throw new Error(`Config Outside Schema: ${issue}`);

	return { given, createConfig };
}

async function fixtureVersions(workspaceRoot: string) {
	const env = {
		...forgeEnvironment(workspaceRoot),
		COREPACK_ENABLE_AUTO_PIN: "0",
	};

	async function probe(command: string) {
		const result = await runCommand(command, ["--version"], {
			cwd: workspaceRoot,
			env,
		});

		if (result.exitCode !== 0) throw new Error(result.stderr);
		return result.stdout.trim().replace(/^v/, "");
	}

	const [node, pnpm] = await Promise.all([probe("node"), probe("pnpm")]);
	return { node, pnpm };
}

let versions: Awaited<ReturnType<typeof fixtureVersions>> | undefined;
export async function seedProject(
	workspace: ScenarioProject,
	config: Record<string, unknown>,
) {
	const { createConfig } = scenarioConfig(config);
	if (
		process.env.FORGE_RECORD_CONFIGS ||
		createConfig.path !== "./project" ||
		createConfig.runtime !== "Node.js" ||
		(createConfig.packageManager ?? "pnpm") !== "pnpm" ||
		createConfig.web === undefined
	) {
		await createProject(workspace, config);
		return;
	}

	const { seedFromConfig } = await import(
		"../../../../packages/cli/tests/seed-config"
	);

	await writeJson(
		join(workspace.workspaceRoot, "forge.config.json"),
		createConfig,
	);

	versions ??= await fixtureVersions(workspace.workspaceRoot);
	await seedFromConfig(workspace.workspaceRoot, versions);
}

export async function createProject(
	workspace: ScenarioProject,
	config: Record<string, unknown>,
	options?: {
		readonly cliPath?: string;
		readonly baseline?: true;
		readonly env?: NodeJS.ProcessEnv;
		readonly install?: boolean;
	},
) {
	const configPath = join(workspace.workspaceRoot, "forge.config.json");
	const { createConfig } = scenarioConfig(config, options?.baseline);

	await writeJson(configPath, createConfig);

	const result = await runForge(
		workspace.workspaceRoot,
		[
			"create",
			"--config",
			configPath,
			...(options?.install ? [] : ["--no-install"]),
			"--no-git",
		],
		{
			cliPath: options?.cliPath,
			env: options?.env,
			workspaceRoot: workspace.workspaceRoot,
		},
	);

	const recordDirectory = process.env.FORGE_RECORD_CONFIGS;
	if (recordDirectory)
		await writeJson(
			join(
				recordDirectory,
				`${basename(workspace.workspaceRoot)}-${randomUUID()}.json`,
			),
			createConfig,
		);

	return result;
}

export async function addAddon(
	projectRoot: string,
	addonId: string,
	options?: {
		readonly cliPath?: string;
		readonly env?: NodeJS.ProcessEnv;
	},
) {
	return await runForge(projectRoot, ["add", addonId], {
		cliPath: options?.cliPath,
		env: options?.env,
		workspaceRoot: dirname(projectRoot),
	});
}

export async function removeAddon(
	projectRoot: string,
	addonId: string,
	options?: {
		readonly cliPath?: string;
		readonly env?: NodeJS.ProcessEnv;
	},
) {
	return await runForge(projectRoot, ["remove", addonId], {
		cliPath: options?.cliPath,
		env: options?.env,
		workspaceRoot: dirname(projectRoot),
	});
}

export async function updateProject(
	projectRoot: string,
	options?: {
		readonly cliPath?: string;
		readonly env?: NodeJS.ProcessEnv;
	},
) {
	await runForge(projectRoot, ["update"], {
		cliPath: options?.cliPath,
		env: options?.env,
		workspaceRoot: dirname(projectRoot),
	});
}

export async function expectRun(
	workspace: ScenarioProject,
	command: string,
	args: ReadonlyArray<string>,
) {
	const result = await runCommand(command, args, {
		cwd: workspace.projectRoot,
		env: forgeEnvironment(workspace.workspaceRoot),
	});

	expect(
		result.exitCode,
		`${command} ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`,
	).toBe(0);

	return result;
}

export async function expectCleanTree(workspace: ScenarioProject) {
	const status = await expectRun(workspace, "git", ["status", "--porcelain"]);
	expect(status.stdout).toBe("");
}

export async function commitFixture(workspace: ScenarioProject) {
	await expectRun(workspace, "git", ["add", "."]);
	await expectRun(workspace, "git", [
		"-c",
		"user.name=Forge",
		"-c",
		"user.email=forge@example.com",
		"-c",
		"commit.gpgsign=false",
		"-c",
		"core.hooksPath=/dev/null",
		"-c",
		"maintenance.auto=false",
		"commit",
		"-qm",
		"fixture",
	]);
}

const randomSecretPattern = /^(?:AUTH_SECRET|WORKER_SECRET)=.*$/gm;

const installConfigFiles = [
	"package.json",
	"pnpm-workspace.yaml",
	".npmrc",
	".yarnrc.yml",
	"bunfig.toml",
];

const TurboTaskSchema = Schema.StructWithRest(
	Schema.Struct({
		cache: Schema.optional(Schema.Boolean),
		inputs: Schema.optional(Schema.Array(Schema.String)),
	}),
	[Schema.Record(Schema.String, Schema.Unknown)],
);

const TurboConfigSchema = Schema.StructWithRest(
	Schema.Struct({
		globalDependencies: Schema.optional(Schema.Array(Schema.String)),
		globalEnv: Schema.optional(Schema.Array(Schema.String)),
		tasks: Schema.optional(Schema.Record(Schema.String, TurboTaskSchema)),
	}),
	[Schema.Record(Schema.String, Schema.Unknown)],
);

const decodeTurboConfig = Schema.decodeUnknownSync(TurboConfigSchema);
// Turbo hashes the random forge.json ids but never the root .env that dotenv feeds builds.
async function replayableTurboEnvironment(
	workspace: ScenarioProject,
): Promise<NodeJS.ProcessEnv> {
	const config = decodeTurboConfig(
		JSON.parse(
			await readFile(join(workspace.projectRoot, "turbo.json"), "utf-8"),
		),
	);

	const tasks = Object.fromEntries(
		Object.entries(config.tasks ?? {}).map(([name, task]) => [
			name,
			task.cache === false
				? task
				: {
						...task,
						inputs: [...(task.inputs ?? ["$TURBO_DEFAULT$"]), "!forge.json"],
					},
		]),
	);

	const configPath = join(workspace.workspaceRoot, "turbo.json");
	await writeJson(configPath, {
		...config,
		globalDependencies: [
			...(config.globalDependencies ?? []),
			...installConfigFiles,
		],
		globalEnv: [...(config.globalEnv ?? []), "FORGE_SMOKE_ENV_DIGEST"],
		tasks,
	});

	const env = await readFile(
		join(workspace.projectRoot, ".env"),
		"utf-8",
	).catch(() => "");

	return {
		FORGE_SMOKE_ENV_DIGEST: createHash("sha256")
			.update(env.replace(randomSecretPattern, ""))
			.digest("hex"),
		TURBO_ROOT_TURBO_JSON: configPath,
	};
}

const installArgsFor: Record<
	"pnpm" | "npm" | "yarn" | "bun",
	ReadonlyArray<string>
> = {
	bun: ["install"],
	npm: ["install"],
	pnpm: ["install"],
	yarn: ["install"],
};

const typecheckArgsFor: Record<
	"pnpm" | "npm" | "yarn" | "bun",
	ReadonlyArray<string>
> = {
	bun: ["run", "typecheck"],
	npm: ["run", "typecheck"],
	pnpm: ["typecheck"],
	yarn: ["typecheck"],
};

const buildArgsFor: Record<
	"pnpm" | "npm" | "yarn" | "bun",
	ReadonlyArray<string>
> = {
	bun: ["run", "build"],
	npm: ["run", "build"],
	pnpm: ["build"],
	yarn: ["build"],
};

const lintDiagnosticPattern = /Found [1-9]\d* (?:warning|info)/;

export function lintScriptsFor(
	manifest: { readonly config?: { readonly linter?: string } },
	scripts: Readonly<Record<string, string>> | undefined,
): ReadonlyArray<string> {
	const linter = manifest.config?.linter;
	if (linter !== undefined && scripts?.check === undefined)
		throw new Error(`Missing Check Script: ${linter}`);

	return ["check", "check:ws"].filter((script) => scripts?.[script]);
}

export function lintScriptFailure(
	script: string,
	result: ForgeCommandResult,
): string | undefined {
	if (result.exitCode !== 0)
		return `${script} failed with code ${result.exitCode}`;

	const output = stripVTControlCharacters(`${result.stdout}\n${result.stderr}`);
	if (lintDiagnosticPattern.test(output))
		return `${script} reported warnings or infos`;

	return undefined;
}

async function expectLintScriptsPass(
	workspace: ScenarioProject,
	pm: "pnpm" | "npm" | "yarn" | "bun",
) {
	const manifest = await readJson<{
		readonly config?: { readonly linter?: string };
	}>(join(workspace.projectRoot, ".forge", "manifest.json"));

	const { scripts } = await readJson<{
		readonly scripts?: Readonly<Record<string, string>>;
	}>(join(workspace.projectRoot, "package.json"));

	for (const script of lintScriptsFor(manifest, scripts)) {
		const result = await runCommand(pm, ["run", script], {
			cwd: workspace.projectRoot,
			env: forgeEnvironment(workspace.workspaceRoot),
		});

		expect(
			lintScriptFailure(script, result),
			`${pm} run ${script}\n${result.stdout}\n${result.stderr}`,
		).toBeUndefined();
	}
}

export async function expectInstallAndTypecheck(
	workspace: ScenarioProject,
	pm: "pnpm" | "npm" | "yarn" | "bun",
) {
	const installResult = await runCommand(pm, installArgsFor[pm], {
		cwd: workspace.projectRoot,
		env: forgeEnvironment(workspace.workspaceRoot),
	});

	expect(
		installResult.exitCode,
		`${pm} install failed with code ${installResult.exitCode}\n${installResult.stdout}\n${installResult.stderr}`,
	).toBe(0);

	await expectLintScriptsPass(workspace, pm);

	const result = await runCommand(pm, typecheckArgsFor[pm], {
		cwd: workspace.projectRoot,
		env: {
			...forgeEnvironment(workspace.workspaceRoot),
			...(await replayableTurboEnvironment(workspace)),
		},
	});

	reportTurboCache(workspace, "typecheck", result);

	expect(
		result.exitCode,
		`${pm} typecheck failed with code ${result.exitCode}\n${result.stdout}\n${result.stderr}`,
	).toBe(0);
}

export async function expectInstallAndBuild(
	workspace: ScenarioProject,
	pm: "pnpm" | "npm" | "yarn" | "bun",
	installEnv?: NodeJS.ProcessEnv,
	buildEnv?: NodeJS.ProcessEnv,
) {
	const installResult = await runCommand(pm, installArgsFor[pm], {
		cwd: workspace.projectRoot,
		env: { ...forgeEnvironment(workspace.workspaceRoot), ...installEnv },
	});

	expect(
		installResult.exitCode,
		`${pm} install failed with code ${installResult.exitCode}\n${installResult.stdout}\n${installResult.stderr}`,
	).toBe(0);

	await expectLintScriptsPass(workspace, pm);

	const buildResult = await runCommand(pm, buildArgsFor[pm], {
		cwd: workspace.projectRoot,
		env: {
			...buildEnv,
			...forgeEnvironment(workspace.workspaceRoot),
			...(await replayableTurboEnvironment(workspace)),
		},
	});

	reportTurboCache(workspace, "build", buildResult);

	expect(
		buildResult.exitCode,
		`${pm} build failed with code ${buildResult.exitCode}\n${buildResult.stdout}\n${buildResult.stderr}`,
	).toBe(0);

	return installResult;
}

export async function expectProductionInstall(workspace: ScenarioProject) {
	const result = await runCommand(
		"pnpm",
		[
			"install",
			"--prod",
			"--frozen-lockfile",
			"--config.confirm-modules-purge=false",
		],
		{
			cwd: workspace.projectRoot,
			env: forgeEnvironment(workspace.workspaceRoot),
		},
	);

	expect(
		result.exitCode,
		`Production Install Failed: code ${result.exitCode}\n${result.stdout}\n${result.stderr}`,
	).toBe(0);

	expect(
		await pathExists(join(workspace.projectRoot, "node_modules/turbo")),
		"Production Install Kept Dev Tools: node_modules/turbo",
	).toBe(false);
}

export async function expectInstallBuildAndTypecheck(
	workspace: ScenarioProject,
	pm: "pnpm" | "npm" | "yarn" | "bun",
	installEnv?: NodeJS.ProcessEnv,
	buildEnv?: NodeJS.ProcessEnv,
) {
	const installResult = await expectInstallAndBuild(
		workspace,
		pm,
		installEnv,
		buildEnv,
	);

	const typecheckResult = await runCommand(pm, typecheckArgsFor[pm], {
		cwd: workspace.projectRoot,
		env: {
			...forgeEnvironment(workspace.workspaceRoot),
			...(await replayableTurboEnvironment(workspace)),
		},
	});

	reportTurboCache(workspace, "typecheck", typecheckResult);

	expect(
		typecheckResult.exitCode,
		`${pm} typecheck failed with code ${typecheckResult.exitCode}\n${typecheckResult.stdout}\n${typecheckResult.stderr}`,
	).toBe(0);

	return installResult;
}

export async function renameModuleRoot(
	projectRoot: string,
	currentRoot: string,
	nextRoot: string,
) {
	await rename(join(projectRoot, currentRoot), join(projectRoot, nextRoot));
}
