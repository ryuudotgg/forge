import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { compareCliVersions, parseJsonDocument } from "@ryuugg/core";
import { catalogRef, type VersionKey } from "@ryuugg/generators";
import { describe, expect, it } from "vitest";
import {
	createProject,
	expectRun,
	forgeCliPath,
	pathExists,
	readLockfile,
	readManifest,
	runCommand,
	type ScenarioProject,
	tryRunForge,
} from "../utils/harness";

const referenceConfig = {
	addons: ["vitest", "github-ci", "lefthook", "commitlint"],
	authentication: "better-auth",
	authMethods: ["passkey", "email-otp"],
	authPlugins: ["organization"],
	backend: "hono",
	database: "postgresql",
	emailProvider: "resend",
	linter: "oxc",
	orm: "drizzle",
	packageManager: "pnpm",
	rpc: "orpc",
	style: "tailwind",
	web: "tanstack-router",
	webName: "app",
};

const projectName = "acme";

type Kept = () => Promise<void>;
type Drift = (projectRoot: string) => Promise<Kept>;

type JsonNode = NonNullable<
	ReturnType<typeof parseJsonDocument>
>["root"]["members"][number]["value"];

function requiredEnv(name: string) {
	const value = process.env[name];
	if (value === undefined) throw new Error(`Missing N-1 Variable: ${name}`);
	return value;
}

function escapeRegExp(value: string) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function publishedAbove(name: string, floor: string) {
	const result = await runCommand("npm", ["view", name, "versions", "--json"], {
		cwd: requiredEnv("FORGE_N1_SCRATCH_ROOT"),
	});

	if (result.exitCode !== 0)
		throw new Error(`Registry Lookup Failed: ${name}\n${result.stderr}`);

	const published: unknown = JSON.parse(result.stdout);
	if (!Array.isArray(published))
		throw new Error(`Unreadable Registry Versions: ${name}`);

	const major = floor.split(".")[0];
	const next = published
		.filter((version) => typeof version === "string")
		.filter((version) => /^\d+\.\d+\.\d+$/.test(version))
		.filter((version) => version.split(".")[0] === major)
		.filter((version) => (compareCliVersions(version, floor) ?? 0) > 0)
		.sort((left, right) => compareCliVersions(left, right) ?? 0)[0];

	return next;
}

async function catalogLine(projectRoot: string, name: string) {
	const path = join(projectRoot, "pnpm-workspace.yaml");
	const lines = (await readFile(path, "utf-8")).split("\n");
	const entry = new RegExp(
		`^([ \\t]+"?${escapeRegExp(name)}"?:[ \\t]*)(\\S+)[ \\t]*$`,
	);

	let block = "";
	const indexes = lines.flatMap((line, index) => {
		if (/^\S/.test(line)) block = line;
		return /^catalogs?:/.test(block) && entry.test(line) ? [index] : [];
	});

	const [index] = indexes;
	if (indexes.length !== 1 || index === undefined)
		throw new Error(
			`Missing Catalog Entry: ${name} appears ${indexes.length} times in the catalogs`,
		);

	const [, key = "", value = ""] = entry.exec(lines[index] ?? "") ?? [];
	return { index, key, lines, path, value };
}

function raiseCatalogVersion(key: VersionKey): Drift {
	const { name, version: floor } = catalogRef(key);

	return async (projectRoot) => {
		const parsed = /^([\^~]?)(\d+\.\d+\.\d+)$/.exec(floor);
		if (parsed === null)
			throw new Error(`Unsupported Drift Floor: ${name} ${floor}`);

		const ahead = await publishedAbove(name, parsed[2] ?? "");
		if (ahead === undefined) {
			console.warn(
				`::warning title=N-1 drift skipped::${name} has no stable release above ${floor} in its major`,
			);

			return async () => {};
		}

		const raised = `${parsed[1]}${ahead}`;
		const {
			index,
			key: prefix,
			lines,
			path,
		} = await catalogLine(projectRoot, name);

		lines[index] = `${prefix}${raised}`;
		await writeFile(path, lines.join("\n"), "utf-8");

		return async () => {
			const { value } = await catalogLine(projectRoot, name);
			expect(value, `${name} in the catalog`).toBe(raised);
		};
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addPackageEntry(
	path: string,
	field: "dependencies" | "scripts",
	key: string,
	value: string,
): Drift {
	return async (projectRoot) => {
		const file = join(projectRoot, path);
		const text = await readFile(file, "utf-8");
		const indent = /^\s+/.exec(text.split("\n")[1] ?? "")?.[0] ?? "\t";
		const json: unknown = JSON.parse(text);
		if (!isRecord(json)) throw new Error(`Unreadable JSON: ${path}`);

		const entries = json[field];
		const edited = {
			...json,
			[field]: { ...(isRecord(entries) ? entries : {}), [key]: value },
		};

		await writeFile(file, `${JSON.stringify(edited, null, indent)}\n`, "utf-8");

		return async () => {
			const after: unknown = JSON.parse(await readFile(file, "utf-8"));
			expect(valueAt(after, [field, key]), `${key} in ${path}`).toBe(value);
		};
	};
}

function valueAt(value: unknown, path: ReadonlyArray<string>): unknown {
	return path.reduce<unknown>(
		(current, key) =>
			typeof current === "object" && current !== null
				? Object.entries(current).find(([name]) => name === key)?.[1]
				: undefined,
		value,
	);
}

function keysSharingALine(text: string) {
	const document = parseJsonDocument(text, "jsonc");
	if (document === undefined) throw new Error("Unreadable JSON: turbo.json");

	const keysByLine = new Map<number, Array<ReadonlyArray<string>>>();
	const visit = (node: JsonNode, path: ReadonlyArray<string>) => {
		if (node.kind === "object")
			for (const member of node.members) {
				const memberPath = [...path, member.key];
				const line = text.slice(0, member.start).split("\n").length;

				keysByLine.set(line, [...(keysByLine.get(line) ?? []), memberPath]);
				visit(member.value, memberPath);
			}

		if (node.kind === "array")
			node.items.forEach((item, index) => {
				visit(item.value, [...path, String(index)]);
			});
	};

	visit(document.root, []);

	return {
		paths: [...keysByLine.values()].filter((paths) => paths.length > 1).flat(),
		value: document.value,
	};
}

function rewriteOneKeyPerLine(path: string): Drift {
	return async (projectRoot) => {
		const file = join(projectRoot, path);
		const user: unknown = JSON.parse(await readFile(file, "utf-8"));

		await writeFile(file, `${JSON.stringify(user, null, 2)}\n`, "utf-8");

		return async () => {
			const shared = keysSharingALine(await readFile(file, "utf-8"));
			const untouched = shared.paths.filter((keyPath) =>
				isDeepStrictEqual(
					valueAt(user, keyPath),
					valueAt(shared.value, keyPath),
				),
			);

			expect(
				untouched.map((keyPath) => keyPath.join(".")),
				`keys of ${path} Forge did not change but moved onto a shared line`,
			).toEqual([]);
		};
	};
}

async function headingFiles(root: string, heading: RegExp) {
	const entries = await readdir(root, { recursive: true, withFileTypes: true });
	const sources = entries
		.filter((entry) => entry.isFile() && /\.[jt]sx$/.test(entry.name))
		.map((entry) => join(entry.parentPath, entry.name));

	const contents = await Promise.all(
		sources.map(async (file) => ({
			file,
			text: await readFile(file, "utf-8"),
		})),
	);

	return contents.filter(({ text }) => heading.test(text));
}

function editHomeHeading(root: string): Drift {
	const edited = "Acme, run by its owner";

	return async (projectRoot) => {
		const homes = await headingFiles(
			join(projectRoot, root),
			new RegExp(`>\\s*${projectName}\\s*</h1>`),
		);

		const [home] = homes;
		if (homes.length !== 1 || home === undefined)
			throw new Error(
				`Missing Home Heading: ${homes.length} files under ${root} hold the ${projectName} heading`,
			);

		await writeFile(
			home.file,
			home.text.replace(
				new RegExp(`>\\s*${projectName}\\s*</h1>`),
				`>${edited}</h1>`,
			),
			"utf-8",
		);

		return async () => {
			const kept = await headingFiles(
				join(projectRoot, root),
				new RegExp(`>\\s*${edited}\\s*</h1>`),
			);

			expect(kept, `the edited heading under ${root}`).toHaveLength(1);
		};
	};
}

const drift: ReadonlyArray<Drift> = [
	raiseCatalogVersion("vite"),
	raiseCatalogVersion("hono"),
	raiseCatalogVersion("zod"),
	addPackageEntry(
		"apps/app/package.json",
		"scripts",
		"lint:mine",
		"oxlint src",
	),
	addPackageEntry(
		"apps/app/package.json",
		"dependencies",
		"date-fns",
		"^4.1.0",
	),
	rewriteOneKeyPerLine("turbo.json"),
	editHomeHeading("apps/app/src"),
];

async function expectStateIntegrity(workspace: ScenarioProject) {
	const [manifest, lockfile] = await Promise.all([
		readManifest(workspace.projectRoot),
		readLockfile(workspace.projectRoot),
	]);

	const moduleIds = new Set(Object.keys(manifest.modules));
	const definitionIds = new Set([
		...Object.values(manifest.modules).flatMap(
			(module) => module.definitionIds,
		),
		...manifest.installs.map((install) => install.definitionId),
	]);

	const strayTargets = manifest.installs.flatMap((install) =>
		install.targets.flatMap((target) =>
			target.kind === "module" && !moduleIds.has(target.moduleId)
				? [`${install.definitionId} -> ${target.moduleId}`]
				: [],
		),
	);

	expect(strayTargets, "installs targeting a missing module").toEqual([]);

	const artifacts = Object.values(lockfile.artifacts);
	const paths = artifacts.map(({ path }) => path);
	expect(new Set(paths).size, "artifact paths recorded twice").toBe(
		paths.length,
	);

	const strayDefinitions = artifacts.flatMap((artifact) =>
		artifact.definitionIds.length === 0
			? [`${artifact.path} has no definition`]
			: artifact.definitionIds
					.filter((id) => !definitionIds.has(id))
					.map((id) => `${artifact.path} -> ${id}`),
	);

	expect(strayDefinitions, "artifacts naming no installed definition").toEqual(
		[],
	);

	const missingBases = (
		await Promise.all(
			artifacts.map(async (artifact) =>
				artifact.base === undefined ||
				(await pathExists(
					join(workspace.projectRoot, ".forge/bases", artifact.base.hash),
				))
					? []
					: [artifact.path],
			),
		)
	).flat();

	expect(missingBases, "artifacts whose stored base is missing").toEqual([]);
}

async function managedPaths(workspace: ScenarioProject) {
	const lockfile = await readLockfile(workspace.projectRoot);
	return new Set(Object.values(lockfile.artifacts).map(({ path }) => path));
}

async function pathsManagedToday(scratchRoot: string, cliPath: string) {
	const workspaceRoot = await mkdtemp(join(scratchRoot, "n1-today-"));
	const today = { projectRoot: join(workspaceRoot, "project"), workspaceRoot };

	await createProject(
		today,
		{ ...referenceConfig, name: projectName },
		{ cliPath },
	);

	const paths = await managedPaths(today);
	await rm(workspaceRoot, { force: true, recursive: true });

	return paths;
}

async function expectUnchangedByUpdate(
	workspace: ScenarioProject,
	cliPath: string,
) {
	await expectRun(workspace, "git", ["add", "--all"]);

	const update = await tryRunForge(workspace.projectRoot, ["update"], {
		cliPath,
		workspaceRoot: workspace.workspaceRoot,
	});

	const changed = await expectRun(workspace, "git", [
		"status",
		"--porcelain",
		"--untracked-files=all",
	]);

	expect(update.exitCode, `${update.stdout}\n${update.stderr}`).toBe(0);
	expect(
		changed.stdout
			.split("\n")
			.filter((line) => line.length > 0 && !line.startsWith("A  ")),
		"files outside .gitignore a second forge update changed",
	).toEqual([]);
}

describe.runIf(process.env.FORGE_N1 === "1")("N-1 evolution", () => {
	it("updates a drifted baseline project with no flag", async () => {
		const scratchRoot = requiredEnv("FORGE_N1_SCRATCH_ROOT");
		await mkdir(scratchRoot, { recursive: true });

		const workspaceRoot = await mkdtemp(join(scratchRoot, "n1-"));
		const workspace = {
			projectRoot: join(workspaceRoot, "project"),
			workspaceRoot,
		};

		const todayCli = process.env.FORGE_N1_TODAY_CLI ?? forgeCliPath;
		const expectedPaths = await pathsManagedToday(scratchRoot, todayCli);

		await createProject(
			workspace,
			{ ...referenceConfig, name: projectName },
			{ cliPath: requiredEnv("FORGE_N1_BASELINE_CLI"), baseline: true },
		);

		await expectRun(workspace, "git", ["init", "-q"]);

		const kept: Kept[] = [];
		for (const apply of drift) kept.push(await apply(workspace.projectRoot));

		const update = await tryRunForge(workspace.projectRoot, ["update"], {
			cliPath: todayCli,
			workspaceRoot,
		});

		expect(
			update.exitCode,
			`forge update refused the drifted project\n${update.stdout}\n${update.stderr}`,
		).toBe(0);

		for (const check of kept) await check();

		const managed = await managedPaths(workspace);
		expect(
			[...expectedPaths].filter((path) => !managed.has(path)),
			"paths today's CLI manages that the update left out",
		).toEqual([]);

		await expectStateIntegrity(workspace);
		await expectUnchangedByUpdate(workspace, todayCli);

		await expectRun(workspace, "pnpm", ["install"]);
		await expectRun(workspace, "pnpm", ["typecheck"]);
		await expectRun(workspace, "pnpm", ["build"]);

		await rm(workspaceRoot, { force: true, recursive: true });
	}, 900_000);
});
