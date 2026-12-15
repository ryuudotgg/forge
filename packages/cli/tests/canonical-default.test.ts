import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readConfigRecord, readFlags } from "../src/config/input";
import { orchestrate } from "../src/orchestrator";
import { endRun, runContext, startRun } from "../src/run";
import { steps } from "../src/steps";

const terminal = vi.hoisted(
	(): { input?: PassThrough; output?: PassThrough; screen: string } => ({
		screen: "",
	}),
);

vi.mock("@clack/prompts", async (importOriginal) => {
	const clack = await importOriginal<typeof import("@clack/prompts")>();
	const bound = () => ({ input: terminal.input, output: terminal.output });

	return {
		...clack,
		select: (options: Parameters<typeof clack.select>[0]) =>
			clack.select({ ...options, ...bound() }),
		multiselect: (options: Parameters<typeof clack.multiselect>[0]) =>
			clack.multiselect({ ...options, ...bound() }),
		confirm: (options: Parameters<typeof clack.confirm>[0]) =>
			clack.confirm({ ...options, ...bound() }),
		text: (options: Parameters<typeof clack.text>[0]) =>
			clack.text({ ...options, ...bound() }),
	};
});

const actionSteps = new Set([
	"intro",
	"summary",
	"generate",
	"installDeps",
	"gitInit",
	"outro",
]);

const configSteps = steps.filter((step) => !actionSteps.has(step.id));

const namePrompt = "What is the name of your project?";

async function wizardWithEnter(selectPrevious: string[] = []) {
	const input = new PassThrough();
	const output = new PassThrough();
	terminal.input = input;
	terminal.output = output;
	terminal.screen = "";
	output.on("data", (chunk) => {
		terminal.screen += String(chunk);
	});

	let named = false;
	const keys = setInterval(() => {
		if (!named && terminal.screen.includes(namePrompt)) {
			named = true;
			input.write("x");
		}

		const prompt = selectPrevious[0];
		if (prompt && terminal.screen.includes(prompt)) {
			input.write("\u001b[A");
			selectPrevious.shift();
		}

		input.write("\r");
	}, 20);

	startRun(runContext("apply", "ask"));

	try {
		return await orchestrate(configSteps, { values: {}, nones: new Set() });
	} finally {
		clearInterval(keys);
		endRun();
	}
}

async function unattended(input: Parameters<typeof orchestrate>[1]) {
	startRun(runContext("apply", "default"));

	try {
		return await orchestrate(configSteps, input);
	} finally {
		endRun();
	}
}

describe("the canonical default", () => {
	let directory = "";
	let previous = "";

	beforeEach(async () => {
		previous = process.cwd();
		directory = await mkdtemp(join(tmpdir(), "forge-canonical-"));
		process.chdir(directory);
	});

	afterEach(async () => {
		process.chdir(previous);
		await rm(directory, { force: true, recursive: true });
	});

	it("chooses hosted WorkOS through the wizard without an ORM or RPC", async () => {
		const wizard = await wizardWithEnter([
			"Do you want to use an RPC API",
			"What is your preferred database?",
			"What is your preferred way to handle authentication?",
		]);

		const flags = await unattended(
			readFlags({
				name: "x",
				web: "nextjs",
				backend: "self",
				auth: "workos",
				database: "none",
				orm: "none",
				rpc: "none",
				yes: true,
			}),
		);

		expect(wizard).toEqual(flags);
		expect(wizard.authentication).toBe("workos");
	}, 30_000);

	it("is the same from the wizard's Enter, a name only config and --yes", async () => {
		const fromWizard = await wizardWithEnter();
		const fromConfig = await unattended(readConfigRecord({ name: "x" }));
		const fromFlags = await unattended(readFlags({ name: "x", yes: true }));

		expect(fromConfig).toEqual(fromWizard);
		expect(fromFlags).toEqual(fromWizard);
		expect(fromWizard).toMatchObject({
			name: "x",
			slug: "x",
			path: "./x",
			platforms: ["web"],
			web: "nextjs",
			linter: "biome",
			database: "mysql",
			databaseProvider: "planetscale",
			authentication: "better-auth",
		});
	}, 30_000);
});
