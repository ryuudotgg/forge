import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { templates } from "../src/template";
import { toolingRecipes } from "../src/tooling/templates";

const secret = "private-sentinel";
const bot = "github-actions[bot]";
const branch = "forge/updates";

const recipe = toolingRecipes["github/forge-update.yml"];
const workflow = templates.render(recipe, { PRODUCER: "bash fixture.sh" });
const run = Schema.Struct({ run: Schema.String });
const action = Schema.Struct({ uses: Schema.String });
const parsed: unknown = parse(workflow);
const { jobs } = Schema.decodeUnknownSync(
	Schema.Struct({
		jobs: Schema.Struct({
			preview: Schema.Struct({
				steps: Schema.Tuple([action, action, run, run, action]),
			}),
			report: Schema.Struct({ steps: Schema.Tuple([action, run]) }),
		}),
	}),
)(parsed);

interface Report {
	title: string;
	body: string;
	number: number;
	state: string;
	user: { login: string };
}

function fakeGitHub(head: () => string | undefined) {
	const issues: Report[] = [];
	const pulls: Report[] = [];
	const writes: unknown[] = [];
	const server = createServer(async (request, response) => {
		const url = new URL(request.url ?? "", "http://localhost");
		const [, , , resource, id] = url.pathname.split("/");
		response.setHeader("content-type", "application/json");

		if (request.headers.authorization === "Bearer limited") {
			response.writeHead(403, { "x-ratelimit-remaining": "0" }).end();
			return;
		}

		if (
			request.headers.authorization === "Bearer denied" ||
			(request.headers.authorization === "Bearer no-pulls" &&
				request.method === "POST")
		) {
			response.writeHead(403).end(JSON.stringify({ message: secret }));
			return;
		}

		if (!resource) {
			response.end(
				JSON.stringify({ default_branch: "trunk", owner: { login: "owner" } }),
			);

			return;
		}

		if (resource === "activity") {
			response.end(
				JSON.stringify([
					{
						ref: "refs/heads/forge/updates",
						after: head(),
						actor: {
							login:
								request.headers.authorization === "Bearer human-push"
									? "alice"
									: bot,
						},
					},
				]),
			);

			return;
		}

		const reports = resource === "pulls" ? pulls : issues;
		if (request.method === "GET") {
			const rows = reports.filter(
				(row) =>
					url.searchParams.get("state") === "all" || row.state === "open",
			);

			response.end(
				JSON.stringify(
					resource === "issues"
						? rows
						: rows.map((row) => ({
								...row,
								base: { ref: "trunk" },
								head: {
									ref: branch,
									repo: { full_name: "sample" },
									sha: head(),
								},
							})),
				),
			);

			return;
		}

		const data: unknown = JSON.parse(await text(request));
		writes.push({ method: request.method, path: url.pathname, data });
		const existing = reports.find((row) => row.number === Number(id));
		const row = existing ?? {
			number: reports.length + 1,
			user: { login: bot },
			state: "open",
			title: "",
			body: "",
		};

		Object.assign(row, data);
		if (!existing) reports.unshift(row);

		response.end(JSON.stringify(row));
	});

	return { server, issues, pulls, writes };
}

const cleanup: Array<() => void> = [];
afterEach(() => {
	for (const close of cleanup.splice(0)) close();
});

async function fixture() {
	const root = mkdtempSync(join(tmpdir(), "forge-update-"));
	cleanup.push(() => rmSync(root, { recursive: true, force: true }));

	const repo = join(root, "sample.git");
	const preview = join(root, "forge-preview");
	const artifact = join(root, "forge-verified");
	mkdirSync(repo);

	const env = {
		PATH: process.env.PATH,
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		DEFAULT_BRANCH: "trunk",
		GITHUB_REPOSITORY: "sample",
		GITHUB_REF: "refs/heads/trunk",
		GITHUB_EVENT_NAME: "schedule",
		GITHUB_SERVER_URL: pathToFileURL(root).href,
		RUNNER_TEMP: root,
	};

	function git(...args: string[]) {
		return execFileSync("git", args, {
			cwd: repo,
			env,
			encoding: "utf8",
		}).trimEnd();
	}

	git("init", "-q", "-b", "trunk");
	git("config", "user.name", "Developer");
	git("config", "user.email", "developer@example.org");

	writeFileSync(join(repo, "file"), "old\n");
	mkdirSync(join(repo, ".github/workflows"), { recursive: true });
	writeFileSync(join(repo, ".github/workflows/ci.yml"), "old\n");
	writeFileSync(join(repo, ".env"), secret);

	git("add", "file", ".github");
	git("commit", "-qm", "base");
	const baseSha = git("rev-parse", "HEAD");
	const clean = { version: 1, baseSha, status: "clean" };
	const refused = {
		...clean,
		status: "refused",
		items: [
			{ path: "a<b", key: "`@someone>" },
			{ path: ".env", key: "API_KEY" },
		],
	};

	const head = () =>
		git("branch", "--list", branch) ? git("rev-parse", branch) : undefined;

	const { server, issues, pulls, writes } = fakeGitHub(head);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	cleanup.push(() => server.close());
	const address = server.address();
	if (!address || typeof address === "string")
		throw new Error("Missing API Address");

	const runtime = {
		...env,
		GITHUB_SHA: baseSha,
		GITHUB_API_URL: `http://127.0.0.1:${address.port}`,
	};

	const reportFile = join(root, "report.cjs");
	writeFileSync(reportFile, jobs.report.steps[1].run);

	function produce(
		result: unknown,
		patch?: string,
		fail = false,
		sha = baseSha,
	) {
		rmSync(preview, { recursive: true, force: true });
		rmSync(artifact, { recursive: true, force: true });
		writeFileSync(
			join(repo, "fixture.sh"),
			[
				"cat .env",
				"cat .env >&2",
				'cp result.json "$FORGE_PREVIEW"',
				patch ? 'cp patch.diff "$FORGE_PREVIEW"' : "",
				fail ? "exit 1" : "",
			].join("\n"),
		);

		writeFileSync(join(repo, "result.json"), JSON.stringify(result));
		if (patch) writeFileSync(join(repo, "patch.diff"), patch);

		const producer = spawnSync(
			"bash",
			["-eo", "pipefail", "-c", jobs.preview.steps[2].run],
			{ env: runtime, cwd: repo, encoding: "utf8" },
		);

		expect(producer.stdout + producer.stderr).not.toContain(secret);
		if (producer.status !== 0) return false;

		const verify = spawnSync(
			process.execPath,
			["-e", jobs.preview.steps[3].run],
			{
				env: { ...runtime, GITHUB_JOB: "preview", GITHUB_SHA: sha },
				cwd: repo,
				encoding: "utf8",
			},
		);

		expect(verify.stdout + verify.stderr).not.toContain(secret);

		for (const file of readdirSync(artifact))
			expect(readFileSync(join(artifact, file), "utf8")).not.toContain(secret);

		return verify.status === 0;
	}

	async function report(overrides: Record<string, string> = {}) {
		const cwd = mkdtempSync(join(root, "runner-"));
		return promisify(execFile)(process.execPath, [reportFile], {
			cwd,
			env: {
				...runtime,
				GITHUB_JOB: "report",
				GITHUB_TOKEN: secret,
				...overrides,
			},
		});
	}

	async function twice(result: unknown, patch?: string) {
		expect(produce(result, patch)).toBe(true);
		rmSync(preview, { recursive: true });
		cpSync(artifact, preview, { recursive: true });

		const initial = await report();
		const first = { writes: writes.length, head: head() };
		const repeated = await report();
		for (const { stdout, stderr } of [initial, repeated])
			expect(stdout + stderr).not.toContain(secret);

		expect({ writes: writes.length, head: head() }).toEqual(first);
		expect(JSON.stringify(writes)).not.toContain(secret);
	}

	return {
		git,
		artifact,
		head,
		issues,
		pulls,
		writes,
		clean,
		refused,
		produce,
		report,
		twice,
	};
}

function hash(patch: string) {
	return createHash("sha256").update(patch).digest("hex");
}

function changed(base: object, path = "file", content = "new") {
	const patch = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+${content}\n`;
	const result = {
		...base,
		status: "changed",
		paths: [path],
		patchSha256: hash(patch),
	};

	return { result, patch };
}

describe("Forge update workflow", { timeout: 30_000 }, () => {
	it("gates both triggers and limits writes to the reporter", () => {
		expect(parsed).toMatchObject({
			on: { schedule: [{ cron: "0 4 * * 1" }], workflow_dispatch: null },
			concurrency: {
				group: `forge-update-\${{ github.ref }}`,
				"cancel-in-progress": false,
			},
			permissions: {},
			jobs: {
				preview: {
					if: "github.event_name == 'schedule' || github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
					permissions: { contents: "read" },
					outputs: { artifact: `\${{ steps.upload.outputs.artifact-id }}` },
					steps: [
						{ with: { "persist-credentials": false } },
						{ with: { "node-version-file": ".nvmrc" } },
						{ shell: "bash" },
						{ shell: "node {0}" },
						{
							with: {
								path: `\${{ runner.temp }}/forge-verified/result.json\n\${{ runner.temp }}/forge-verified/patch.diff\n`,
								name: `forge-preview-\${{ github.run_id }}-\${{ github.run_attempt }}`,
							},
						},
					],
				},
				report: {
					needs: "preview",
					permissions: {
						contents: "write",
						issues: "write",
						"pull-requests": "write",
					},
					steps: [
						{
							with: {
								path: `\${{ runner.temp }}/forge-preview`,
								"artifact-ids": `\${{ needs.preview.outputs.artifact }}`,
								"merge-multiple": true,
							},
						},
						{
							shell: "node {0}",
							env: { GITHUB_TOKEN: `\${{ secrets.GITHUB_TOKEN }}` },
						},
					],
				},
			},
		});

		expect(workflow.match(/: write\b/g)).toHaveLength(3);
		expect(workflow).not.toMatch(/continue-on-error|always\(\)/);
		expect(jobs.report.steps[0].uses).toMatch(/^actions\/download-artifact@/);

		const renovate: unknown = JSON.parse(
			readFileSync(
				new URL("../../../.github/renovate.json", import.meta.url),
				"utf8",
			),
		);

		const { customManagers } = Schema.decodeUnknownSync(
			Schema.Struct({
				customManagers: Schema.Array(
					Schema.Struct({
						managerFilePatterns: Schema.Array(Schema.String),
						matchStrings: Schema.Array(Schema.String),
					}),
				),
			}),
		)(renovate);

		const path = `packages/generators/templates/${recipe.path}`;
		const expressions = customManagers
			.filter((manager) =>
				manager.managerFilePatterns.some((pattern) =>
					new RegExp(pattern.slice(1, -1)).test(path),
				),
			)
			.flatMap((manager) => manager.matchStrings);

		const pins = expressions.flatMap((expression) =>
			Array.from(
				workflow.matchAll(new RegExp(expression, "g")),
				(match) => match.groups?.depName,
			),
		);

		expect(pins).toEqual([
			"actions/checkout",
			"actions/setup-node",
			"actions/upload-artifact",
			"actions/download-artifact",
		]);
	});

	it("reports only escaped locations, preserves the old branch and closes the issue on recovery", async () => {
		const f = await fixture();
		const { result, patch } = changed(f.clean);
		await f.twice(result, patch);
		const previous = f.head();

		await f.twice(f.refused);
		expect(f.pulls[0]?.state).toBe("closed");
		expect(f.issues).toMatchObject([
			{ title: "Forge update needs attention", state: "open" },
		]);

		expect(f.issues[0]?.body).toContain(
			"<code>a&lt;b</code> <code>&#96;&#64;someone&gt;</code>",
		);

		expect(f.head()).toBe(previous);

		expect(f.issues[0]?.body).toContain(
			"<code>.env</code> <code>API&#95;KEY</code>",
		);

		const manual = changed(f.clean, ".github/workflows/ci.yml", secret);
		await f.twice(manual.result, manual.patch);

		expect(readdirSync(f.artifact)).toEqual(["result.json"]);
		expect(f.issues).toHaveLength(1);
		expect(f.issues[0]?.body).toContain(".github/workflows/ci.yml");
		expect(f.head()).toBe(previous);

		await f.twice(f.clean);
		expect(f.issues[0]?.state).toBe("closed");
	});

	it("ignores human reports and unmarked bot reports", async () => {
		const f = await fixture();
		const unrelated = [
			{
				number: 1,
				state: "open",
				user: { login: "alice" },
				body: "<!-- forge-update:v1 -->",
				title: "Forge update needs attention",
			},
			{
				number: 2,
				state: "open",
				user: { login: bot },
				body: "",
				title: "Forge update needs attention",
			},
		];

		f.issues.push(...unrelated);
		f.pulls.push(
			...unrelated.map((row) => ({
				...row,
				title: "chore: update Forge project",
			})),
		);

		await f.twice(f.clean);
		expect(f.writes).toEqual([]);
		await f.twice(f.refused);
		expect(f.issues).toHaveLength(3);
		expect(f.writes).toMatchObject([
			{ method: "POST", path: "/repos/sample/issues" },
		]);
	});

	it("rejects a failed producer and unsafe or mismatched payloads before upload and on download", async () => {
		const f = await fixture();
		const { result, patch } = changed(f.clean);
		expect(f.produce(result, patch, true)).toBe(false);

		const link =
			"diff --git a/link b/link\nnew file mode 120000\n--- /dev/null\n+++ b/link\n@@ -0,0 +1 @@\n+file\n";

		const badInputs: Array<[unknown, string?]> = [
			[{ ...f.clean, version: 2 }],
			[{ ...f.clean, baseSha: "0".repeat(40) }],
			[{ ...f.clean, status: "other" }],
			[{ ...f.clean, value: secret }],
			[{ ...f.refused, items: [{ path: "file", key: "k", value: secret }] }],
			[{ ...f.refused, items: [{ path: "../file" }] }],
			[f.refused, patch],
			[{ ...result, patchSha256: "0".repeat(64) }, patch],
			[{ ...result, paths: ["other"] }, patch],
			[{ ...result, paths: ["link"], patchSha256: hash(link) }, link],
			[{ ...result, paths: [".env"] }, patch],
		];

		for (const [input, diff] of badInputs) {
			expect(f.produce(input, diff)).toBe(false);
			expect(readdirSync(f.artifact)).toEqual([]);
			await expect(f.report()).rejects.toMatchObject({
				stderr: expect.not.stringContaining(secret),
			});
		}

		expect(f.head()).toBeUndefined();
		expect(f.writes).toEqual([]);
	});

	it("fails with permission instructions and keeps API errors private", async () => {
		const f = await fixture();
		expect(f.produce(f.refused)).toBe(true);
		await expect(f.report({ GITHUB_TOKEN: "limited" })).rejects.toThrow(
			"rate limited",
		);

		await expect(f.report({ GITHUB_TOKEN: "denied" })).rejects.toMatchObject({
			stderr: expect.stringMatching(
				/^Forge .*allow Actions to create pull requests\.\n$/,
			),
		});

		expect(f.writes).toEqual([]);
	});

	it("recovers a bot push after PR creation failed and the base advanced", async () => {
		const f = await fixture();
		const { result, patch } = changed(f.clean);
		expect(f.produce(result, patch)).toBe(true);

		await expect(f.report({ GITHUB_TOKEN: "no-pulls" })).rejects.toThrow();
		expect(f.head()).toBeDefined();
		expect(f.pulls).toHaveLength(0);
		await expect(f.report({ GITHUB_TOKEN: "human-push" })).rejects.toThrow(
			"could not verify forge/updates",
		);

		expect(f.pulls).toHaveLength(0);

		f.git("commit", "--allow-empty", "-qm", "new base");
		const baseSha = f.git("rev-parse", "HEAD");

		expect(f.produce({ ...result, baseSha }, patch, false, baseSha)).toBe(true);
		await f.report({ GITHUB_SHA: baseSha });
		expect(f.pulls).toHaveLength(1);
		expect(f.git("rev-parse", `${branch}^1`)).toBe(baseSha);
	});

	it("leaves human commits intact and refuses stale or foreign runs", async () => {
		const f = await fixture();
		const { result, patch } = changed(f.clean);
		expect(f.produce(result, patch)).toBe(true);
		await expect(
			f.report({ GITHUB_REF: "refs/heads/other" }),
		).rejects.toThrow();

		expect(f.head()).toBeUndefined();

		await f.twice(result, patch);
		expect(f.git("diff", "--cached", "--name-only")).toBe("");

		f.git("switch", "-q", branch);
		f.git("commit", "--allow-empty", "-qm", "human");
		f.git("switch", "-q", "trunk");
		const human = f.head();

		const next = changed(f.clean, "file", "different");
		expect(f.produce(next.result, next.patch)).toBe(true);
		await expect(f.report()).rejects.toThrow();
		expect(f.head()).toBe(human);

		f.git("commit", "--allow-empty", "-qm", "new base");
		expect(f.produce(f.clean)).toBe(true);
		await expect(f.report()).rejects.toThrow();
		expect(f.pulls[0]?.state).toBe("open");
		expect(f.writes).toHaveLength(1);
	});

	it("keeps large refusal reports within the GitHub issue limit", async () => {
		const f = await fixture();
		const items = Array.from({ length: 1000 }, (_, index) => ({
			path: "a".repeat(80),
			key: String(index),
		}));

		await f.twice({ ...f.refused, items });
		expect(f.issues[0]?.body.length).toBeLessThanOrEqual(65536);
		expect(f.issues[0]?.body).toContain("Additional conflicts:");
	});

	it("updates one pull request and leaves its branch intact when clean", async () => {
		const f = await fixture();
		await f.twice(f.clean);
		expect(f.writes).toEqual([]);

		for (const content of ["first", "second"]) {
			const pull = f.pulls[0];
			if (pull) pull.body += "\r\nAdditional review";
			const { result, patch } = changed(f.clean, "file", content);
			await f.twice(result, patch);
			expect(f.git("show", `${branch}:file`)).toBe(content);
			expect(f.pulls).toMatchObject([
				{ title: "chore: update Forge project", head: branch, state: "open" },
			]);
		}

		expect(f.pulls[0]?.body).toContain("Additional review");
		const pull = f.pulls[0];
		if (!pull) throw new Error("Missing Update PR");

		pull.body = "<!-- forge-update:v1 -->\n\nKeep this note";

		await f.report();
		expect(pull.body).toContain("Keep this note");

		const head = f.head();
		await f.twice(f.clean);
		expect(f.pulls[0]?.state).toBe("closed");
		expect(f.head()).toBe(head);
	});
});
