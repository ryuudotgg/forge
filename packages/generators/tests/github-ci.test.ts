import { execFileSync, spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";
import { plannedProject } from "./planner-harness";

const managers = ["pnpm", "npm", "Yarn", "Bun"] as const;
const action = Schema.Struct({ uses: Schema.String });
const command = Schema.Struct({ name: Schema.String, run: Schema.String });
const job = Schema.Struct({
	permissions: Schema.Record(Schema.String, Schema.String),
	steps: Schema.Array(Schema.Union([action, command])),
});

const decodeWorkflow = Schema.decodeUnknownSync(
	Schema.Struct({
		env: Schema.Struct({ FORCE_COLOR: Schema.Number }),
		jobs: Schema.Record(Schema.String, job),
	}),
);

async function fixture(
	packageManager: (typeof managers)[number],
	vitest: boolean,
) {
	const plan = await plannedProject({
		slug: "acme",
		web: "nextjs",
		packageManager,
		addons: vitest ? ["github-ci", "vitest"] : ["github-ci"],
	});

	function content(path: string) {
		const file = plan.writes.find((write) => write.path === path);
		if (!file) throw new Error(`Missing Write: ${path}`);
		return file.content;
	}

	const cwd = mkdtempSync(join(tmpdir(), "forge-ci-"));
	onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
	writeFileSync(join(cwd, "package.json"), content("package.json"));
	mkdirSync(join(cwd, "apps/web"), { recursive: true });
	writeFileSync(
		join(cwd, "apps/web/package.json"),
		content("apps/web/package.json"),
	);

	const workflow: unknown = parse(content(".github/workflows/ci.yml"));
	const { env, jobs } = decodeWorkflow(workflow);
	const commands = Object.values(jobs).flatMap(({ permissions, steps }) => {
		expect(permissions).toEqual({ contents: "read" });
		expect(steps[1]).toEqual({ uses: "./tooling/github/setup" });
		return steps.filter((step) => "run" in step);
	});

	return {
		cwd,
		commands,
		env: { ...process.env, FORCE_COLOR: String(env.FORCE_COLOR) },
	};
}

describe("generated GitHub CI", () => {
	it("leaves CI out when only Vitest is selected", async () => {
		const plan = await plannedProject({
			slug: "acme",
			web: "nextjs",
			addons: ["vitest"],
		});

		expect(plan.writes.map((write) => write.path)).not.toContain(
			".github/workflows/ci.yml",
		);
	});

	it.each(managers)(
		"runs only the root test script with %s",
		async (manager) => {
			const pm = manager.toLowerCase();
			const record = managers
				.map((name) => `${name.toLowerCase()}() { echo "$FUNCNAME $*"; }`)
				.join("\n");

			for (const vitest of [false, true]) {
				const { cwd, commands, env } = await fixture(manager, vitest);
				const scripts = commands.map((step) => step.run);
				const calls = execFileSync(
					"bash",
					["-e", "-c", [record, ...scripts].join("\n")],
					{ cwd, env, encoding: "utf8" },
				);

				const prefix = pm === "npm" || pm === "bun" ? `${pm} run` : pm;

				expect(calls.trim().split("\n")).toEqual([
					`${prefix} check:ws`,
					`${prefix} typecheck`,
					...(vitest ? [`${pm} run test`] : []),
				]);
			}
		},
	);

	it("picks up root script edits without regenerating CI", async () => {
		const { cwd, commands, env } = await fixture("npm", false);
		const step = commands.find(({ name }) => name === "Test");
		if (!step) throw new Error("Missing Step: test");

		const script = `npm() { echo "$*" >> calls; command npm "$@"; }\n${step.run}`;

		const root = join(cwd, "package.json");
		const manifest: { scripts: Record<string, string> } = JSON.parse(
			readFileSync(root, "utf8"),
		);

		writeFileSync(
			join(cwd, "apps/web/package.json"),
			JSON.stringify({ name: "web", scripts: { test: "echo web >> runs" } }),
		);

		const run = (test?: unknown) => {
			writeFileSync(
				root,
				JSON.stringify({
					...manifest,
					packageManager: undefined,
					scripts: { ...manifest.scripts, test },
				}),
			);

			return spawnSync("bash", ["-e", "-c", script], { cwd, env }).status;
		};

		expect(run("echo root >> runs")).toBe(0);
		expect(run("exit 7")).toBe(7);

		expect(run()).toBe(0);
		expect(run("")).toBe(0);
		expect(run("   ")).toBe(0);
		expect(run(42)).toBe(0);
		expect(readFileSync(join(cwd, "calls"), "utf8")).toBe(
			"run test\nrun test\n",
		);

		expect(readFileSync(join(cwd, "runs"), "utf8")).toBe("root\n");
	});
});
