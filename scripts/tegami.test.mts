import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { verifyRelease } from "./verify-release.mts";

const script = fileURLToPath(new URL("./tegami.mts", import.meta.url));

const env = Object.fromEntries(
	Object.entries(process.env).filter(
		([key]) =>
			key !== "CI" &&
			key !== "GITHUB_ACTIONS" &&
			key !== "FORCE_COLOR" &&
			!/TOKEN/.test(key),
	),
);

function run(
	cwd: string,
	command: string,
	args: string[],
	extraEnv: Record<string, string> = {},
) {
	const result = spawnSync(command, args, {
		cwd,
		encoding: "utf8",
		env: { ...env, ...extraEnv },
	});

	return {
		output: `${result.stdout}${result.stderr}`,
		status: result.status,
		stdout: result.stdout.trim(),
	};
}

function git(cwd: string, ...args: string[]) {
	const result = run(cwd, "git", args);
	assert.equal(result.status, 0, result.output);
	return result.stdout;
}

function write(cwd: string, path: string, content: string) {
	mkdirSync(dirname(join(cwd, path)), { recursive: true });
	writeFileSync(join(cwd, path), content);
}

function fixtureRepo() {
	const cwd = mkdtempSync(join(tmpdir(), "forge-tegami-"));

	write(
		cwd,
		"package.json",
		JSON.stringify({ name: "fixture", packageManager: "pnpm@12.15.0" }),
	);

	write(cwd, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
	write(
		cwd,
		"packages/cli/package.json",
		JSON.stringify({ name: "@ryuugg/forge", version: "0.0.0" }),
	);

	git(cwd, "init", "--quiet", "--initial-branch=main");
	git(cwd, "config", "user.name", "Forge Test");
	git(cwd, "config", "user.email", "test@forge.invalid");
	git(cwd, "config", "commit.gpgsign", "false");
	git(cwd, "config", "core.hooksPath", "/dev/null");

	git(cwd, "add", "-A");
	git(cwd, "commit", "--quiet", "-m", "chore: init");

	return cwd;
}

function changeFile(heading: string, body: string) {
	return `---\npackages:\n  "@ryuugg/forge": patch\n---\n\n${heading}\n\n${body}\n`;
}

function utcDate() {
	return new Intl.DateTimeFormat("en-US", {
		dateStyle: "long",
		timeZone: "UTC",
	}).format(new Date());
}

function tegami(cwd: string, ...args: string[]) {
	return run(cwd, process.execPath, [script, ...args]);
}

describe("tegami version", () => {
	test("keeps tab indentation in bumped and unchanged manifests", () => {
		const cwd = pendingRelease();
		const result = tegami(cwd, "version");
		assert.equal(result.status, 0, result.output);

		assert.match(
			readFileSync(join(cwd, "packages/cli/package.json"), "utf8"),
			/^\t"version": "0\.0\.1"/m,
		);

		assert.match(
			readFileSync(join(cwd, "package.json"), "utf8"),
			/^\t"name": "fixture"/m,
		);
	});

	test("renders change files in the pretty changelog shape", () => {
		const cwd = fixtureRepo();

		write(
			cwd,
			".tegami/2026-10-01-yarn-hang.md",
			changeFile(
				"### 🐛 Yarn installs finish",
				"`forge create` no longer hangs when Yarn\nasks for a linker.",
			),
		);

		git(cwd, "add", "-A");
		git(cwd, "commit", "--quiet", "-m", "fix: stop the yarn hang (#57)");

		write(
			cwd,
			".tegami/2026-10-02-faster-installs.md",
			changeFile(
				"### 🎨 Faster installs",
				"Scaffolded projects install in half the time.",
			),
		);

		git(cwd, "add", "-A");
		git(cwd, "commit", "--quiet", "-m", "feat: speed up installs");

		const sha = git(cwd, "rev-parse", "HEAD");
		const short = git(cwd, "rev-parse", "--short", "HEAD");

		const before = utcDate();
		const result = tegami(cwd, "version");
		assert.equal(result.status, 0, result.output);

		const changelog = readFileSync(
			join(cwd, "packages/cli/CHANGELOG.md"),
			"utf8",
		);

		const date = changelog.includes(`_${before}_`) ? before : utcDate();

		assert.equal(
			changelog,
			[
				"## 0.0.1",
				"",
				`_${date}_`,
				"",
				"### 🎨 Improved",
				"",
				`- **Faster installs** ([${short}](https://github.com/ryuudotgg/forge/commit/${sha}))\\`,
				"  Scaffolded projects install in half the time.",
				"",
				"### 🐛 Fixed",
				"",
				"- **Yarn installs finish** ([#57](https://github.com/ryuudotgg/forge/pull/57))\\",
				"  `forge create` no longer hangs when Yarn asks for a linker.",
				"",
			].join("\n"),
		);
	});

	test("links a renamed change file to the pull request that added it", () => {
		const cwd = fixtureRepo();

		write(
			cwd,
			".tegami/2026-10-01-draft.md",
			changeFile(
				"### 🐛 Yarn installs finish",
				"Wrapped lines stay one paragraph, see <https://forge.dev>.",
			),
		);

		git(cwd, "add", "-A");
		git(cwd, "commit", "--quiet", "-m", "fix: stop the yarn hang (#57)");

		git(cwd, "mv", ".tegami/2026-10-01-draft.md", ".tegami/2026-10-01-yarn.md");
		git(cwd, "commit", "--quiet", "-m", "chore: rename the change file");

		const result = tegami(cwd, "version");
		assert.equal(result.status, 0, result.output);

		assert.match(
			readFileSync(join(cwd, "packages/cli/CHANGELOG.md"), "utf8"),
			/\*\*Yarn installs finish\*\* \(\[#57\]\(https:\/\/github\.com\/ryuudotgg\/forge\/pull\/57\)\)\\\n {2}Wrapped lines stay one paragraph, see <https:\/\/forge\.dev>\.\n/,
		);
	});
});

const valid = "### 🐛 Yarn installs finish";

const refusals: [string, string, string][] = [
	[
		"a name outside the format",
		".tegami/Yarn_Hang.md",
		changeFile(valid, "Body."),
	],
	[
		"no heading",
		".tegami/2026-10-01-no-heading.md",
		'---\npackages:\n  "@ryuugg/forge": patch\n---\n\nJust a body.\n',
	],
	[
		"a heading with no category",
		".tegami/2026-10-01-no-category.md",
		changeFile("### Yarn installs finish", "Body."),
	],
	[
		"a heading other than ###",
		".tegami/2026-10-01-wrong-depth.md",
		changeFile("## 🐛 Yarn installs finish", "Body."),
	],
	[
		"a misspelled package",
		".tegami/2026-10-01-misspelled.md",
		changeFile(valid, "Body.").replace("@ryuugg/forge", "@ryugg/forge"),
	],
	[
		"a list",
		".tegami/2026-10-01-list.md",
		changeFile(valid, "Body:\n- one\n- two"),
	],
	[
		"a table",
		".tegami/2026-10-01-table.md",
		changeFile(valid, "| a | b |\n| - | - |\n| 1 | 2 |"),
	],
	[
		"a code block",
		".tegami/2026-10-01-code.md",
		changeFile(valid, "Run this:\n```sh\nforge create\n```"),
	],
	[
		"a second paragraph",
		".tegami/2026-10-01-paragraphs.md",
		changeFile(valid, "First paragraph.\n\nSecond paragraph."),
	],
	[
		"HTML after the first line",
		".tegami/2026-10-01-html.md",
		changeFile(valid, 'First line.\n<img src="x.png">'),
	],
];

describe("tegami refuses a change file outside the format", () => {
	for (const [name, path, content] of refusals)
		for (const args of [["version"], ["version", "--dry-run"]])
			test(`${name}, ${args.join(" ")}`, () => {
				const cwd = fixtureRepo();
				write(cwd, path, content);

				const result = tegami(cwd, ...args);
				assert.notEqual(result.status, 0, result.output);
				assert.ok(
					result.output.includes(`Invalid Change File: ${path}`),
					result.output,
				);
			});
});

function note(cwd: string, overrides: Record<string, string> = {}) {
	const answers = {
		category: "fixed",
		title: "Yarn linker keeps its choice",
		bump: "patch",
		body: "`forge create` keeps the Yarn linker it was given.",
		...overrides,
	};

	return tegami(
		cwd,
		"note",
		...Object.entries(answers).flatMap(([name, value]) => [`--${name}`, value]),
	);
}

function changeFiles(cwd: string) {
	const dir = join(cwd, ".tegami");
	return existsSync(dir) ? readdirSync(dir).toSorted() : [];
}

function inTerminal(cwd: string, args: string[], replies: [string, string][]) {
	const quote = (arg: string) => `'${arg.replaceAll("'", "'\\''")}'`;
	const command = `stty cols 120 rows 40; ${[process.execPath, script, ...args].map(quote).join(" ")}; echo "<exit $?>"`;

	const terminal =
		process.platform === "darwin"
			? `script -q /dev/null sh -c ${quote(command)}`
			: `script -qfec ${quote(command)} /dev/null`;

	const child = spawn("sh", ["-c", `cat | ${terminal}`], { cwd, env });

	let output = "";
	let next = 0;

	child.stdout.on("data", (chunk: Buffer) => {
		output += chunk.toString();

		const reply = replies[next];
		if (reply && output.includes(reply[0])) {
			next++;
			child.stdin.write(reply[1]);
		}

		if (/<exit \d+>/.test(output)) child.stdin.end();
	});

	return new Promise<{ output: string; status: number }>((resolve) =>
		child.on("close", () =>
			resolve({ output, status: Number(/<exit (\d+)>/.exec(output)?.[1]) }),
		),
	);
}

describe("tegami note", () => {
	const today = () => new Date().toISOString().slice(0, 10);

	test("writes a dated change file the version run accepts", () => {
		const cwd = fixtureRepo();

		const result = note(cwd);
		assert.equal(result.status, 0, result.output);

		const path = `.tegami/${today()}-yarn-linker-keeps-its-choice.md`;
		assert.equal(result.stdout, path);
		assert.equal(
			readFileSync(join(cwd, path), "utf8"),
			changeFile(
				"### 🐛 Yarn linker keeps its choice",
				"`forge create` keeps the Yarn linker it was given.",
			),
		);

		const preview = tegami(cwd, "version", "--dry-run");
		assert.equal(preview.status, 0, preview.output);
		assert.match(preview.output, /@ryuugg\/forge: 0\.0\.0 -> 0\.0\.1/);
	});

	test("gives a second note on the same day and title its own file", () => {
		const cwd = fixtureRepo();

		assert.equal(note(cwd).status, 0);

		const second = note(cwd, { body: "A second paragraph of news." });
		assert.equal(second.status, 0, second.output);

		const first = `${today()}-yarn-linker-keeps-its-choice.md`;
		const copy = `${today()}-yarn-linker-keeps-its-choice-2.md`;
		assert.deepEqual(changeFiles(cwd), [first, copy].toSorted());
		assert.equal(second.stdout, `.tegami/${copy}`);
		assert.match(
			readFileSync(join(cwd, ".tegami", first), "utf8"),
			/keeps the Yarn linker/,
		);
	});

	const refused: [string, Record<string, string>, string][] = [
		["a body with a list", { body: "Body:\n- one\n- two" }, "holds a list"],
		[
			"an unknown category",
			{ category: "internal" },
			"needs a category of heads-up, new, improved, or fixed, not internal",
		],
		["an empty title", { title: "" }, "has a heading with no title"],
		[
			"an indented code block",
			{ body: "    first line\n    second line" },
			"holds a code block",
		],
	];

	for (const [name, overrides, problem] of refused)
		test(`refuses ${name} and writes nothing`, () => {
			const cwd = fixtureRepo();

			const result = note(cwd, overrides);
			assert.notEqual(result.status, 0, result.output);
			assert.ok(
				result.output.replace(/[│\s]+/g, " ").includes(problem),
				result.output,
			);

			assert.deepEqual(changeFiles(cwd), []);
		});

	test("asks a terminal only for what the flags left out", {
		timeout: 30_000,
	}, async () => {
		const cwd = fixtureRepo();

		const result = await inTerminal(
			cwd,
			["note", "--category", "new", "--bump", "minor"],
			[
				["What is the title of the change?", "Yarn linker choice\r"],
				[
					"Describe the change in one plain paragraph.",
					"Asks for the linker.\r",
				],
			],
		);

		assert.equal(result.status, 0, result.output);
		assert.doesNotMatch(result.output, /Which category|Which bump/);
		assert.equal(
			readFileSync(join(cwd, ".tegami", changeFiles(cwd)[0] ?? ""), "utf8"),
			changeFile("### ✨ Yarn linker choice", "Asks for the linker.").replace(
				"patch",
				"minor",
			),
		);
	});

	test("writes nothing when a terminal prompt is cancelled", {
		timeout: 30_000,
	}, async () => {
		const cwd = fixtureRepo();

		const result = await inTerminal(
			cwd,
			["note", "--category", "fixed", "--bump", "patch"],
			[
				["What is the title of the change?", "Yarn linker\r"],
				["Describe the change in one plain paragraph.", "\x03"],
			],
		);

		assert.notEqual(result.status, 0, result.output);
		assert.match(result.output, /Note Cancelled: no change file written/);
		assert.deepEqual(changeFiles(cwd), []);
	});

	test("asks for nothing and names the missing flags without a terminal", () => {
		const cwd = fixtureRepo();

		const result = tegami(cwd, "note", "--title", "Yarn linker");
		assert.notEqual(result.status, 0, result.output);
		assert.ok(
			result.output
				.replace(/[│\s]+/g, " ")
				.includes("Missing Note Flags: --category, --bump, and --body"),
			result.output,
		);

		assert.deepEqual(changeFiles(cwd), []);
	});
});

const fakeGitHub = fileURLToPath(
	new URL("./fixtures/fake-github.mjs", import.meta.url),
);

interface SentRequest {
	method: string;
	url: string;
	body?: {
		name?: string;
		title?: string;
		body?: string;
		prerelease?: boolean;
		parents?: string[];
		force?: boolean;
		ref?: string;
		sha?: string;
		author?: unknown;
		committer?: unknown;
		reviewers?: string[];
	};
}

interface GitHubSandbox {
	readonly root: string;
	readonly origin: string;
}

interface GitHubRun {
	readonly env?: Record<string, string>;
	readonly sandbox?: GitHubSandbox;
}

function githubSandbox(): GitHubSandbox {
	const root = mkdtempSync(join(tmpdir(), "forge-tegami-publish-"));
	const origin = join(root, "origin.git");

	git(root, "init", "--quiet", "--bare", origin);
	return { root, origin };
}

function withGitHub(
	cwd: string,
	command: string,
	{ env: extraEnv = {}, sandbox = githubSandbox() }: GitHubRun = {},
) {
	const { root, origin } = sandbox;
	const requests = join(root, "requests.jsonl");

	rmSync(requests, { force: true });

	// tegami spawns through tinyexec, which puts node_modules/.bin and the Node binary's own directory ahead of PATH, so a stub on PATH loses to the runner's corepack pnpm.
	write(cwd, "node_modules/.bin/pnpm", "#!/bin/sh\nexit 0\n");
	chmodSync(join(cwd, "node_modules/.bin/pnpm"), 0o755);
	write(cwd, ".git/info/exclude", "node_modules/\n");

	run(cwd, "git", ["remote", "remove", "origin"]);
	git(cwd, "remote", "add", "origin", origin);
	run(cwd, "git", ["push", "--quiet", origin, "HEAD:refs/heads/main"]);
	git(
		cwd,
		"config",
		`url.${origin}.insteadOf`,
		"https://x-access-token:fake@github.com/ryuudotgg/forge.git",
	);

	const result = run(
		cwd,
		process.execPath,
		["--import", fakeGitHub, script, command],
		{
			CI: "true",
			FORGE_TEST_ORIGIN: origin,
			FORGE_TEST_PULLS: join(root, "pulls.json"),
			FORGE_TEST_REQUESTS: requests,
			GITHUB_TOKEN: "fake",
			npm_config_registry: "http://127.0.0.1:9/",
			PATH: `${join(cwd, "node_modules/.bin")}:${process.env.PATH}`,
			...extraEnv,
		},
	);

	const sent: SentRequest[] = existsSync(requests)
		? readFileSync(requests, "utf8")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line))
		: [];

	return { ...result, sent };
}

function publish(cwd: string) {
	return withGitHub(cwd, "publish");
}

function versionRequest(cwd: string, options: GitHubRun = {}) {
	const result = withGitHub(cwd, "version", options);
	const pulls = result.sent.filter(
		({ method, url }) =>
			method === "POST" &&
			url === "https://api.github.com/repos/ryuudotgg/forge/pulls",
	);

	return { ...result, pulls };
}

function releases(sent: SentRequest[]) {
	return sent.filter(
		({ method, url }) =>
			method === "POST" &&
			url === "https://api.github.com/repos/ryuudotgg/forge/releases",
	);
}

function versioned() {
	const cwd = fixtureRepo();

	write(
		cwd,
		".tegami/2026-10-01-yarn-hang.md",
		changeFile(
			"### 🐛 Yarn installs finish",
			"`forge create` no longer hangs when Yarn asks for a linker.",
		),
	);

	git(cwd, "add", "-A");
	git(cwd, "commit", "--quiet", "-m", "fix: stop the yarn hang (#57)");

	const result = tegami(cwd, "version");
	assert.equal(result.status, 0, result.output);

	git(cwd, "add", "-A");
	git(cwd, "commit", "--quiet", "-m", "chore: release");

	return cwd;
}

describe("tegami publish", () => {
	test("creates the GitHub release from the changelog section", () => {
		const cwd = versioned();
		const section = readFileSync(
			join(cwd, "packages/cli/CHANGELOG.md"),
			"utf8",
		);

		write(
			cwd,
			"packages/cli/CHANGELOG.md",
			`${section}\n## 0.0.0\n\nOlder notes.\n`,
		);

		git(cwd, "commit", "--quiet", "-am", "chore: keep older notes");

		const result = publish(cwd);
		assert.equal(result.status, 0, result.output);

		const [release, ...rest] = releases(result.sent);
		assert.ok(release, JSON.stringify(result.sent));
		assert.deepEqual(rest, []);

		assert.equal(
			release.body?.body,
			section.replace(/^## 0\.0\.1\n/, "").trim(),
		);

		assert.equal(release.body?.name, "@ryuugg/forge@0.0.1");
		assert.equal(release.body?.prerelease, false);
	});

	test("marks a prerelease version as a prerelease", () => {
		const cwd = versioned();
		const manifest = join(cwd, "packages/cli/package.json");
		const changelog = join(cwd, "packages/cli/CHANGELOG.md");

		write(
			cwd,
			"packages/cli/package.json",
			readFileSync(manifest, "utf8").replace("0.0.1", "0.1.0-beta.0"),
		);

		write(
			cwd,
			"packages/cli/CHANGELOG.md",
			readFileSync(changelog, "utf8").replace("## 0.0.1", "## 0.1.0-beta.0"),
		);

		git(cwd, "commit", "--quiet", "-am", "chore: enter beta");

		const result = publish(cwd);
		assert.equal(result.status, 0, result.output);

		const [release] = releases(result.sent);
		assert.ok(release, JSON.stringify(result.sent));
		assert.equal(release.body?.name, "@ryuugg/forge@0.1.0-beta.0");
		assert.equal(release.body?.prerelease, true);
		assert.equal(
			release.body?.body,
			readFileSync(changelog, "utf8")
				.replace(/^## 0\.1\.0-beta\.0\n/, "")
				.trim(),
		);
	});

	test("refuses a version with no changelog section before any request", () => {
		const cwd = versioned();

		write(cwd, "packages/cli/CHANGELOG.md", "## 0.0.0\n\nOlder notes.\n");
		git(cwd, "commit", "--quiet", "-am", "chore: drop the section");

		const result = publish(cwd);
		assert.notEqual(result.status, 0, result.output);
		assert.ok(
			result.output.includes(
				"Missing Changelog Section: @ryuugg/forge@0.0.1 has no ## 0.0.1",
			),
			result.output,
		);

		assert.deepEqual(result.sent, []);
	});
});

function commitChange(
	cwd: string,
	file: string,
	heading: string,
	body: string,
	subject: string,
) {
	write(cwd, `.tegami/${file}`, changeFile(heading, body));
	git(cwd, "add", "-A");
	git(cwd, "commit", "--quiet", "-m", subject);
}

const pull = (pr: number) =>
	`[#${pr}](https://github.com/ryuudotgg/forge/pull/${pr})`;

describe("tegami version request", () => {
	test("lists the bump and each change with its text", () => {
		const cwd = fixtureRepo();
		commitChange(
			cwd,
			"2026-10-01-yarn-hang.md",
			"### 🐛 Yarn installs finish",
			"`forge create` no longer hangs when Yarn asks for a linker.",
			"fix: stop the yarn hang (#57)",
		);

		commitChange(
			cwd,
			"2026-10-02-bun-default.md",
			"### 🚨 Bun is the default runtime",
			"Pass `--runtime node` to keep Node.",
			"feat: default to bun (#58)",
		);

		const result = versionRequest(cwd);
		assert.equal(result.status, 0, result.output);
		assert.equal(result.pulls.length, 1, JSON.stringify(result.sent));
		assert.equal(
			result.pulls[0]?.body?.body,
			[
				"| Package | From | To |",
				"| --- | --- | --- |",
				"| `@ryuugg/forge` | `0.0.0` | `0.0.1` |",
				"",
				"### 🚨 Heads up",
				"",
				`- **Bun is the default runtime** (${pull(58)})\\`,
				"  Pass `--runtime node` to keep Node.",
				"",
				"### 🐛 Fixed",
				"",
				`- **Yarn installs finish** (${pull(57)})\\`,
				"  `forge create` no longer hangs when Yarn asks for a linker.",
			].join("\n"),
		);
	});

	test("past GitHub's limit keeps the text of its first categories", () => {
		const cwd = fixtureRepo();
		const text = (word: string) => Array(5000).fill(word).join(" ");
		commitChange(
			cwd,
			"2026-10-01-runtime.md",
			"### 🚨 Bun is the default runtime",
			text("alpha"),
			"feat: default to bun (#5)",
		);

		commitChange(
			cwd,
			"2026-10-02-installs.md",
			"### 🎨 Faster installs",
			text("bravo"),
			"perf: faster installs (#6)",
		);

		commitChange(
			cwd,
			"2026-10-03-yarn.md",
			"### 🐛 Yarn installs finish",
			text("delta"),
			"fix: stop the yarn hang (#7)",
		);

		const result = versionRequest(cwd);
		const body = result.pulls[0]?.body?.body ?? "";

		assert.equal(result.status, 0, result.output);
		assert.ok(
			Buffer.byteLength(body) <= 65_536,
			`${Buffer.byteLength(body)} bytes`,
		);

		assert.ok(
			body.includes(`- **Bun is the default runtime** (${pull(5)})\\\n  alpha`),
		);

		assert.ok(body.includes(`- **Faster installs** (${pull(6)})\\\n  bravo`));
		assert.ok(
			body.endsWith(`### 🐛 Fixed\n\n- **Yarn installs finish** (${pull(7)})`),
			body.slice(-120),
		);
	});

	test("whose titles pass GitHub's limit counts the changes it leaves out", () => {
		const cwd = fixtureRepo();
		const title = (index: number) =>
			`Fix ${index} ${Array(400).fill("word").join(" ")}`;

		for (let index = 10; index < 50; index++)
			write(
				cwd,
				`.tegami/2026-10-01-fix-${index}.md`,
				changeFile(`### 🐛 ${title(index)}`, "Notes."),
			);

		git(cwd, "add", "-A");
		git(cwd, "commit", "--quiet", "-m", "fix: forty fixes (#9)");

		const result = versionRequest(cwd);
		const body = result.pulls[0]?.body?.body ?? "";
		const shown = body
			.split("\n")
			.filter((line) => line.startsWith("- **Fix ")).length;

		assert.equal(result.status, 0, result.output);
		assert.ok(
			Buffer.byteLength(body) <= 65_536,
			`${Buffer.byteLength(body)} bytes`,
		);

		assert.ok(shown > 0 && shown < 40, `${shown} shown`);
		assert.ok(body.includes(`- **${title(10)}** (${pull(9)})\n`));
		assert.ok(
			body.endsWith(
				`\n\nAnd ${40 - shown} more in the changelog this pull request writes.`,
			),
			body.slice(-120),
		);
	});
});

const api = "https://api.github.com/repos/ryuudotgg/forge";
const versionBranch = "tegami/version-packages";
const pinnedDay = { FORGE_TEST_NOW: "2026-10-05T12:00:00Z" };

function pendingRelease() {
	const cwd = fixtureRepo();
	commitChange(
		cwd,
		"2026-10-01-yarn-hang.md",
		"### 🐛 Yarn installs finish",
		"`forge create` no longer hangs when Yarn asks for a linker.",
		"fix: stop the yarn hang (#57)",
	);

	return cwd;
}

describe("public release verification", () => {
	const version = "0.2.1";
	const identity = { name: "@ryuugg/forge", version };
	const metadata = "https://registry.npmjs.org/@ryuugg%2fforge/0.2.1";
	const tarball = "https://registry.npmjs.org/@ryuugg/forge/-/forge-0.2.1.tgz";
	const tags = "https://registry.npmjs.org/-/package/@ryuugg%2fforge/dist-tags";
	function fixture(
		t: TestContext,
		manifest: { name?: string; version?: string; bin?: string } = {},
		output: {
			version?: string;
			help?: string;
			shebang?: string;
			link?: boolean;
		} = {},
	) {
		const root = mkdtempSync(join(tmpdir(), "forge-registry-"));
		t.after(() => rmSync(root, { recursive: true, force: true }));

		const calls = join(root, "calls");
		write(
			root,
			"package/package.json",
			JSON.stringify({
				...identity,
				bin: { forge: "./dist/index.mjs" },
				...manifest,
			}),
		);

		write(
			root,
			"package/dist/output.mjs",
			`export default ${JSON.stringify({
				"--version": output.version ?? "We're on Forge v0.2.1",
				"--help": output.help ?? "Usage: forge [command] [options]",
			})}`,
		);

		write(
			root,
			"package/dist/index.mjs",
			`${output.shebang ?? '#!/bin/sh\n\':\' //; exec node -- "$0" "$@"'}
			import { appendFileSync } from "node:fs";
			import output from "./output.mjs";
			appendFileSync(${JSON.stringify(calls)}, process.argv[2] + "\\n");
			if (Object.keys(process.env).some(key => /TOKEN|NPM_CONFIG/i.test(key))) process.exit(1);
			console.log(output[process.argv[2]]);
		`,
		);

		if (output.link) symlinkSync("index.mjs", join(root, "package/dist/link"));

		const bytes = execFileSync("tar", ["-czf", "-", "package"], { cwd: root });
		const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
		const release = { ...identity, dist: { tarball, integrity } };
		const routes = new Map<string, () => Response>([
			[metadata, () => Response.json(release)],
			[tarball, () => new Response(bytes)],
			[tags, () => Response.json({ latest: version })],
		]);

		let time = 0;
		const runtime = {
			now: () => time,
			async wait(ms: number) {
				time += ms;
			},
			async request(url: string, options: RequestInit) {
				assert.equal(options.credentials, "omit");
				assert.equal(options.redirect, "manual");
				assert.ok(!new Headers(options.headers).has("authorization"));
				assert.ok(options.signal);

				const respond = routes.get(url);
				assert.ok(respond, url);
				return respond();
			},
		};

		return { calls, release, routes, runtime };
	}

	test("waits for public reads and accepts a newer stable latest without changing the tested version", async (t) => {
		const { calls, routes, runtime } = fixture(t);
		const failures = new Map<string, (number | string)[]>([
			[metadata, [404, 503]],
			[tarball, [404, 429]],
			[tags, ["0.2.0", "1.0.0-beta.1", "0.10.0"]],
		]);

		for (const [url, respond] of routes)
			routes.set(url, () => {
				const failure = failures.get(url)?.shift();
				if (typeof failure === "number")
					return new Response(null, { status: failure });

				if (failure) return Response.json({ latest: failure });
				return respond();
			});

		const waits: number[] = [];
		const result = await verifyRelease(version, {
			...runtime,
			async wait(ms) {
				waits.push(ms);
				await runtime.wait(ms);
			},
		});

		assert.deepEqual(waits, Array(6).fill(15_000));
		assert.equal(result.version, version);
		assert.equal(result.latest, "0.10.0");
		assert.equal(
			result.integrity,
			`sha512-${createHash("sha512").update(result.bytes).digest("base64")}`,
		);

		assert.equal(readFileSync(calls, "utf8"), "--version\n--help\n");
	});

	test("shares one deadline across reads and recovers by rerunning verification alone", async (t) => {
		const { routes, runtime } = fixture(t);
		const original = routes.get(metadata);
		assert.ok(original);
		routes.set(metadata, () => {
			if (runtime.now() < 30_000) throw new TypeError("fetch failed");
			return original();
		});

		routes.set(tags, () => Response.json({ latest: "0.2.0" }));

		await assert.rejects(
			verifyRelease(version, runtime),
			/latest.*0\.2\.0.*Check the public package.*rerun only the Verify Release job/,
		);

		assert.equal(runtime.now(), 600_000);

		routes.set(tags, () => Response.json({ latest: version }));
		assert.partialDeepStrictEqual(await verifyRelease(version, runtime), {
			version,
			latest: version,
		});
	});

	test("allows slow transfers but limits stalled attempts to the remaining time", async (t) => {
		const { routes, runtime } = fixture(t);
		const timeouts = t.mock.method(AbortSignal, "timeout");
		routes.set(metadata, () => new Response(null, { status: 404 }));

		await assert.rejects(verifyRelease(version, runtime), /version metadata/);
		const first = timeouts.mock.calls[0].arguments[0];
		assert.equal(first, 120_000);
		assert.equal(timeouts.mock.calls.at(-1)?.arguments[0], 15_000);
	});

	test("refuses redirects and malformed metadata without retrying", async (t) => {
		const { routes, runtime } = fixture(t);
		routes.set(metadata, () => Response.redirect("https://example.org"));
		await assert.rejects(verifyRelease(version, runtime), /Registry Refused/);

		routes.set(metadata, () => new Response("{"));
		await assert.rejects(
			verifyRelease(version, runtime),
			/Invalid JSON: .*version metadata/,
		);

		assert.equal(runtime.now(), 0);
	});

	test("refuses archive links before running the CLI", async (t) => {
		const { calls, runtime } = fixture(t, {}, { link: true });
		await assert.rejects(verifyRelease(version, runtime), /Invalid Tarball/);
		assert.ok(!existsSync(calls));
	});

	test("reports a missing tarball without executing a CLI", async (t) => {
		const { calls, routes, runtime } = fixture(t);
		routes.set(tarball, () => new Response(null, { status: 404 }));

		await assert.rejects(
			verifyRelease(version, runtime),
			/public tarball.*404/,
		);

		assert.equal(runtime.now(), 600_000);
		assert.ok(!existsSync(calls));
	});

	test("rejects metadata, digest and packed identity mismatches before execution or retry", async (t) => {
		const { calls, release, routes, runtime } = fixture(t);
		for (const [change, reason] of [
			[{ name: "forge" }, /Package Mismatch/],
			[{ version: "0.2.10" }, /Package Mismatch/],
			[
				{ dist: { ...release.dist, tarball: "https://example.org/forge.tgz" } },
				/Tarball Mismatch/,
			],
			[
				{
					dist: {
						...release.dist,
						integrity: `sha512-${Buffer.alloc(64).toString("base64")}`,
					},
				},
				/Integrity Mismatch/,
			],
		] satisfies [object, RegExp][]) {
			routes.set(metadata, () => Response.json({ ...release, ...change }));
			await assert.rejects(verifyRelease(version, runtime), reason);
			assert.equal(runtime.now(), 0);
			assert.ok(!existsSync(calls));
		}

		for (const manifest of [
			{ name: "forge" },
			{ version: "0.2.10" },
			{ bin: "wrong.mjs" },
		]) {
			const packed = fixture(t, manifest);
			await assert.rejects(
				verifyRelease(version, packed.runtime),
				/Package Mismatch|Invalid Binary/,
			);

			assert.equal(packed.runtime.now(), 0);
			assert.ok(!existsSync(packed.calls));
		}
	});

	test("rejects a missing Node launcher before executing the package", async (t) => {
		const { calls, runtime } = fixture(t, {}, { shebang: "" });
		await assert.rejects(verifyRelease(version, runtime), /Invalid Launcher/);
		assert.ok(!existsSync(calls));
	});

	test("checks both CLI outputs even when the process exits successfully", async (t) => {
		const wrong = fixture(t, {}, { version: "We're on Forge v0.2.10" });
		await assert.rejects(
			verifyRelease(version, wrong.runtime),
			/CLI Version Mismatch/,
		);

		const empty = fixture(t, {}, { help: "" });
		await assert.rejects(
			verifyRelease(version, empty.runtime),
			/CLI Help Missing/,
		);
	});
});

interface Workflow {
	env?: Record<string, string>;
	on: unknown;
	jobs: Record<
		string,
		{
			needs?: string;
			if?: string;
			permissions?: Record<string, string>;
			steps: {
				name?: string;
				run?: string;
				env?: Record<string, string>;
				uses?: string;
				with?: Record<string, unknown>;
				if?: string;
			}[];
		}
	>;
}

function workflow(name: string): Workflow {
	const path = new URL(`../.github/workflows/${name}.yml`, import.meta.url);
	return parse(readFileSync(path, "utf8"));
}

function workflowStep(
	cwd: string,
	job: Workflow["jobs"][string],
	name: string,
	variables: Record<string, string> = {},
) {
	const step = job.steps.find((step) => step.name === name);
	assert.ok(step?.run, name);

	const output = join(cwd, ".git", "output");
	writeFileSync(output, "");
	const github = 'gh() { echo "$*" >&2; echo "$RESPONSE"; }';
	const result = run(
		cwd,
		"bash",
		["-eo", "pipefail", "-c", `${github}\n${step.run}`],
		{
			...step.env,
			GITHUB_OUTPUT: output,
			GITHUB_REPOSITORY: "ryuudotgg/forge",
			...variables,
		},
	);

	return { ...result, outputs: readFileSync(output, "utf8").trim() };
}

describe("release workflows", () => {
	test("checks pending notes on every push to main after the current CLI release", () => {
		const { on, jobs } = workflow("version");
		assert.deepEqual(on, {
			push: { branches: ["main"] },
			workflow_dispatch: null,
		});

		assert.partialDeepStrictEqual(jobs.version, {
			needs: "pending",
			if: "github.ref == 'refs/heads/main' && needs.pending.outputs.version == 'true'",
			permissions: { contents: "write", "pull-requests": "write" },
		});

		const cwd = pendingRelease();
		function decide(release: { isDraft: boolean } | null, event = "push") {
			const result = workflowStep(cwd, jobs.pending, "Check Notes", {
				GITHUB_EVENT_NAME: event,
				RESPONSE: JSON.stringify({ data: { repository: { release } } }),
			});

			assert.equal(result.status, 0, result.output);
			return result;
		}

		const published = decide({ isDraft: false });
		assert.match(published.output, /tag=v0\.0\.0\b/);
		assert.equal(published.outputs, "version=true");

		assert.equal(decide(null).outputs, "version=false");
		assert.equal(decide({ isDraft: true }).outputs, "version=false");
		assert.equal(decide(null, "workflow_dispatch").outputs, "version=true");

		git(cwd, "rm", "-q", ".tegami/2026-10-01-yarn-hang.md");
		git(cwd, "commit", "-qm", "chore: consume notes");
		assert.equal(decide({ isDraft: false }).outputs, "version=false");
	});

	test("a publish retry must run on the commit that set the lock", () => {
		const { pending } = workflow("publish").jobs;
		const cwd = pendingRelease();
		function retry() {
			return workflowStep(cwd, pending, "Check Publish Lock", {
				GITHUB_EVENT_NAME: "workflow_dispatch",
				GITHUB_SHA: git(cwd, "rev-parse", "HEAD"),
			});
		}

		assert.equal(retry().outputs, "publish=false");

		const result = tegami(cwd, "version");
		assert.equal(result.status, 0, result.output);
		git(cwd, "add", "-A");
		git(cwd, "commit", "-qm", "chore: release 0.0.1");
		assert.equal(retry().outputs, "publish=true");

		git(cwd, "commit", "--allow-empty", "-qm", "chore: later change");
		const stale = retry();
		assert.equal(stale.status, 1);
		assert.equal(stale.outputs, "");
	});

	test("only a merged version PR in this repository can publish its lock", () => {
		const { on, jobs } = workflow("publish");
		assert.deepEqual(on, {
			push: { branches: ["main"], paths: [".tegami/publish-lock.yaml"] },
			workflow_dispatch: {
				inputs: {
					docs_only: {
						description:
							"Publish the current stable documentation without writing to npm",
						type: "boolean",
						default: false,
					},
				},
			},
		});

		assert.partialDeepStrictEqual(jobs, {
			pending: { if: "github.ref == 'refs/heads/main' && !inputs.docs_only" },
			smoke: {
				needs: "pending",
				if: "needs.pending.outputs.publish == 'true'",
			},
			publish: {
				environment: "npm",
				needs: "smoke",
				permissions: { "id-token": "write" },
			},
		});

		const cwd = fixtureRepo();
		const sha = git(cwd, "rev-parse", "HEAD");
		const release = {
			base: { ref: "main" },
			head: { ref: versionBranch, repo: { full_name: "ryuudotgg/forge" } },
			merged_at: "2026-12-14T11:09:11Z",
			merge_commit_sha: sha,
		};

		function check(pulls: unknown[]) {
			const result = workflowStep(
				cwd,
				jobs.pending,
				"Require Version Pull Request",
				{
					GITHUB_SHA: sha,
					RESPONSE: JSON.stringify(pulls),
				},
			);

			assert.ok(
				result.output.includes(`repos/ryuudotgg/forge/commits/${sha}/pulls`),
			);

			return result.status;
		}

		assert.equal(check([release]), 0);
		assert.equal(check([]), 1);
		assert.equal(check([{ ...release, merged_at: null }]), 1);
		assert.equal(check([{ ...release, merge_commit_sha: "other" }]), 1);
		assert.equal(check([{ ...release, base: { ref: "other" } }]), 1);
		assert.equal(
			check([{ ...release, head: { ...release.head, ref: "other" } }]),
			1,
		);

		assert.equal(
			check([
				{
					...release,
					head: { ...release.head, repo: { full_name: "fork/forge" } },
				},
			]),
			1,
		);
	});

	test("a successful publish or docs-only dispatch verifies the main release anonymously", () => {
		const {
			env,
			jobs: { verify },
		} = workflow("publish");

		assert.equal(verify.needs, "publish");
		assert.equal(
			verify.if,
			"!cancelled() && github.ref == 'refs/heads/main' && (needs.publish.result == 'success' || (github.event_name == 'workflow_dispatch' && inputs.docs_only))",
		);

		assert.deepEqual(verify.permissions, { contents: "read" });
		assert.ok(!("environment" in verify || "env" in verify));
		assert.doesNotMatch(
			JSON.stringify({ env, verify }),
			/secrets\.|token|registry-url|npm_config/i,
		);

		const [checkout, setup, check, upload] = verify.steps;
		assert.equal(verify.steps.length, 4);
		assert.equal(upload.with?.path, "forge.tgz");
		assert.match(checkout.uses ?? "", /^actions\/checkout@/);
		assert.deepEqual(checkout.with, { "persist-credentials": false });

		assert.match(setup.uses ?? "", /^actions\/setup-node@/);
		assert.equal(setup.with?.["node-version-file"], ".nvmrc");
		assert.ok(!check.if && !check.env);

		const cwd = fixtureRepo();
		write(
			cwd,
			"scripts/verify-release.mts",
			"console.log(process.argv.slice(2).join(' '));",
		);

		const result = workflowStep(cwd, verify, "Verify Release");
		assert.equal(result.status, 0, result.output);
		assert.equal(result.stdout, "0.0.0 --docs");
	});

	test("only the docs environment can promote the verified artifact without npm authority", () => {
		const { docs, deploy, public: check } = workflow("publish").jobs;
		assert.equal(docs.needs, "verify");
		assert.equal(
			docs.steps[0].with?.ref,
			`refs/tags/v\${{ needs.verify.outputs.version }}`,
		);

		assert.equal(docs.steps.at(-1)?.with?.path, "apps/docs/dist");
		assert.deepEqual(deploy.needs, ["verify", "docs"]);
		assert.partialDeepStrictEqual(deploy, {
			environment: "docs",
			concurrency: {
				group: "forge-docs-production",
				queue: "max",
				"cancel-in-progress": false,
			},
		});

		assert.deepEqual(deploy.permissions, { contents: "read" });
		assert.equal(
			deploy.steps.find((step) =>
				step.uses?.startsWith("actions/download-artifact@"),
			)?.with?.["artifact-ids"],
			`\${{ needs.docs.outputs.artifact }}`,
		);

		assert.equal(
			deploy.steps.at(-1)?.env?.SITE_DIGEST,
			`\${{ needs.docs.outputs.digest }}`,
		);

		assert.doesNotMatch(
			JSON.stringify(deploy),
			/id-token|NPM_|tegami publish|pnpm build/i,
		);

		assert.doesNotMatch(
			JSON.stringify([docs, check, ...deploy.steps.slice(0, -1)]),
			/secrets\.|VERCEL_TOKEN/,
		);

		assert.deepEqual(check.needs, ["verify", "docs", "deploy"]);
	});

	test("warns about late notes before publishing and leaves them for the next release", () => {
		const { publish } = workflow("publish").jobs;
		const cwd = pendingRelease();
		const result = workflowStep(cwd, publish, "Warn About Late Notes");

		assert.equal(result.status, 0, result.output);
		assert.match(
			result.stdout,
			/::warning file=\.tegami\/2026-10-01-yarn-hang\.md::/,
		);

		assert.equal(git(cwd, "status", "--porcelain"), "");
		assert.ok(
			publish.steps.findIndex((step) => step.name === "Warn About Late Notes") <
				publish.steps.findIndex((step) => step.run === "pnpm tegami publish"),
		);
	});
});

function restore(cwd: string) {
	git(cwd, "reset", "--quiet", "--hard", "HEAD");
	git(cwd, "clean", "--quiet", "-fd");
}

function inOrigin({ root, origin }: GitHubSandbox, ...args: string[]) {
	return run(root, "git", ["--git-dir", origin, ...args]).stdout;
}

function versionHead(sandbox: GitHubSandbox) {
	return inOrigin(
		sandbox,
		"rev-parse",
		"--verify",
		"--quiet",
		`refs/heads/${versionBranch}`,
	);
}

function sentTo(sent: SentRequest[], method: string, path: string) {
	return sent.filter(
		(request) => request.method === method && request.url === `${api}${path}`,
	);
}

describe("tegami version branch", () => {
	test("is created through the API on top of main", () => {
		const cwd = pendingRelease();
		const sandbox = githubSandbox();
		const main = git(cwd, "rev-parse", "HEAD");

		const result = versionRequest(cwd, { sandbox });
		const head = versionHead(sandbox);
		const [commit] = sentTo(result.sent, "POST", "/git/commits");

		assert.equal(result.status, 0, result.output);
		assert.equal(inOrigin(sandbox, "show", "-s", "--format=%P", head), main);
		assert.equal(
			inOrigin(sandbox, "rev-parse", `${head}^{tree}`),
			git(cwd, "write-tree"),
		);

		assert.equal(commit?.body?.author, undefined);
		assert.equal(commit?.body?.committer, undefined);
		assert.ok(
			result.sent.every(({ body }) => body?.force === undefined),
			JSON.stringify(result.sent),
		);

		assert.equal(sentTo(result.sent, "GET", `/commits/${head}`).length, 1);
		assert.equal(result.pulls.length, 1);
		assert.equal(result.pulls[0]?.body?.title, "chore: release 0.0.1");
		assert.deepEqual(
			sentTo(result.sent, "POST", "/pulls/1/requested_reviewers").map(
				({ body }) => body?.reviewers,
			),
			[["ryuudotgg"]],
		);
	});

	test("with a second change before the merge moves forward and updates the pull request", () => {
		const cwd = pendingRelease();
		const sandbox = githubSandbox();

		const first = versionRequest(cwd, { sandbox, env: pinnedDay });
		const released = versionHead(sandbox);

		assert.equal(first.status, 0, first.output);
		restore(cwd);
		commitChange(
			cwd,
			"2026-10-02-bun-default.md",
			"### 🚨 Bun is the default runtime",
			"Pass `--runtime node` to keep Node.",
			"feat: default to bun (#58)",
		);

		const main = git(cwd, "rev-parse", "HEAD");
		const again = versionRequest(cwd, { sandbox, env: pinnedDay });
		const [update] = sentTo(again.sent, "PATCH", "/pulls/1");

		assert.equal(again.status, 0, again.output);
		assert.equal(
			inOrigin(sandbox, "show", "-s", "--format=%P", versionHead(sandbox)),
			`${main} ${released}`,
		);

		assert.deepEqual(again.pulls, []);
		assert.ok(update?.body?.body?.includes("Bun is the default runtime"));
		assert.equal(
			sentTo(again.sent, "POST", "/pulls/1/requested_reviewers").length,
			1,
		);
	});

	test("already holding this release leaves the branch and pull request alone", () => {
		const cwd = pendingRelease();
		const sandbox = githubSandbox();

		const first = versionRequest(cwd, { sandbox, env: pinnedDay });
		const released = versionHead(sandbox);

		assert.equal(first.status, 0, first.output);
		restore(cwd);

		const again = versionRequest(cwd, { sandbox, env: pinnedDay });

		assert.equal(again.status, 0, again.output);
		assert.equal(versionHead(sandbox), released);
		assert.deepEqual(sentTo(again.sent, "POST", "/git/commits"), []);
		assert.deepEqual(again.pulls, []);
		assert.deepEqual(sentTo(again.sent, "PATCH", "/pulls/1"), []);
		assert.equal(
			sentTo(again.sent, "POST", "/pulls/1/requested_reviewers").length,
			1,
		);
	});

	test("rejects a stale run and opens the version PR on the unrelated push", () => {
		const cwd = pendingRelease();
		const sandbox = githubSandbox();

		write(cwd, "later.txt", "newer work\n");
		git(cwd, "add", "-A");
		git(cwd, "commit", "--quiet", "-m", "feat: newer work (#60)");

		const latest = git(cwd, "rev-parse", "HEAD");
		git(cwd, "push", "--quiet", sandbox.origin, "HEAD:refs/heads/main");
		git(cwd, "reset", "--quiet", "--hard", "HEAD~1");

		const result = versionRequest(cwd, { sandbox });

		assert.equal(result.status, 1, result.output);
		assert.ok(result.output.includes("Main Moved:"), result.output);
		assert.equal(versionHead(sandbox), "");
		assert.deepEqual(result.pulls, []);

		git(cwd, "reset", "--quiet", "--hard", latest);
		const retry = versionRequest(cwd, { sandbox });
		assert.equal(retry.status, 0, retry.output);
		assert.equal(retry.pulls.length, 1);
		assert.equal(
			inOrigin(sandbox, "rev-parse", `${versionHead(sandbox)}^`),
			latest,
		);
	});

	test("refuses when main moves before the branch does", () => {
		const cwd = pendingRelease();
		const sandbox = githubSandbox();

		const result = versionRequest(cwd, {
			sandbox,
			env: { FORGE_TEST_ADVANCE_MAIN: "1" },
		});

		assert.equal(result.status, 1, result.output);
		assert.ok(result.output.includes("Main Moved:"), result.output);
		assert.deepEqual(sentTo(result.sent, "POST", "/git/refs"), []);
		assert.equal(versionHead(sandbox), "");
	});

	test("refuses a commit GitHub did not sign before moving the branch", () => {
		const cwd = pendingRelease();
		const sandbox = githubSandbox();

		const result = versionRequest(cwd, {
			sandbox,
			env: { FORGE_TEST_UNSIGNED: "1" },
		});

		assert.equal(result.status, 1, result.output);
		assert.ok(
			result.output.includes("Unsigned Version Commit:"),
			result.output,
		);

		assert.equal(versionHead(sandbox), "");
		assert.deepEqual(result.pulls, []);
	});

	test("that moved during the run asks for Release again", () => {
		const cwd = pendingRelease();

		const result = versionRequest(cwd, {
			env: { FORGE_TEST_REF_STATUS: "422" },
		});

		assert.equal(result.status, 1, result.output);
		assert.ok(
			result.output.includes(
				`If ${versionBranch} changed during this run, press Release again`,
			),
			result.output,
		);

		assert.deepEqual(result.pulls, []);
	});

	test("refuses a dirty checkout before versioning", () => {
		const cwd = pendingRelease();
		write(cwd, "stray.txt", "left by setup\n");

		const result = versionRequest(cwd);

		assert.equal(result.status, 1, result.output);
		assert.ok(result.output.includes("Dirty Checkout:"), result.output);
		assert.ok(result.output.includes("stray.txt"), result.output);
		assert.ok(existsSync(join(cwd, ".tegami/2026-10-01-yarn-hang.md")));
		assert.deepEqual(result.sent, []);
	});
});
