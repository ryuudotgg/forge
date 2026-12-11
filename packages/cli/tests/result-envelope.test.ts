import { ApplyRefused } from "@ryuugg/core";
import { describe, expect, it, vi } from "vitest";
import type { SubcommandDef } from "../src/commands/registry";
import { runCli } from "../src/index";
import {
	conflictsOf,
	recordChanges,
	refusalsOf,
	resultEnvelope,
	succeed,
} from "../src/outcome";
import { promptPolicyOf, runContext } from "../src/run";

describe("prompt policy", () => {
	it.each([
		["create", {}, true, "ask"],
		["create", {}, false, "refuse"],
		["create", { json: true }, true, "refuse"],
		["create", { yes: true }, false, "default"],
		["create", { json: true, yes: true }, true, "default"],
		["add", { yes: true }, true, "ask"],
		["add", { json: true }, true, "refuse"],
		["remove", {}, false, "refuse"],
	] as const)(
		"%s %j with a terminal %s asks as %s",
		(command, values, terminal, policy) => {
			expect(promptPolicyOf(command, values, terminal)).toBe(policy);
		},
	);
});

describe("result envelope", () => {
	it("reports a done run with its changes, sentence and next command", () => {
		const context = runContext();
		context.report.written.add("b.ts").add("a.ts");
		context.report.message = "We added Drizzle.";
		context.report.next = "pnpm install";

		expect(resultEnvelope("add", context, 0)).toEqual({
			forgeResultVersion: 1,
			command: "add",
			status: "done",
			written: ["a.ts", "b.ts"],
			removed: [],
			moved: [],
			conflicts: [],
			refusals: [],
			next: "pnpm install",
			message: "We added Drizzle.",
		});
	});

	it("turns a soft failure into an error that keeps the written files", () => {
		const context = runContext();
		context.report.written.add("package.json");
		context.report.message = "We created acme in ./acme.";
		context.report.softFailure = "The pnpm install didn't finish.";

		expect(resultEnvelope("create", context, 1)).toMatchObject({
			status: "error",
			written: ["package.json"],
			message: "The pnpm install didn't finish.",
		});
	});

	it("carries a refusal's conflicts and exit status together", () => {
		const context = runContext();
		context.report.ending = {
			status: "refused",
			message: "We couldn't apply this change.",
			conflicts: [
				{ path: "package.json", key: "x", base: null, user: "1", forge: "2" },
			],
			refusals: [],
		};

		const envelope = resultEnvelope("add", context, 2);
		expect(envelope.status).toBe("refused");
		expect(JSON.parse(JSON.stringify(envelope)).conflicts[0]).toEqual({
			path: "package.json",
			key: "x",
			base: null,
			user: "1",
			forge: "2",
		});
	});
});

function jsonCli(run: SubcommandDef["run"]) {
	const exits: Array<(code: number) => void> = [];
	const writeResult = vi.fn();
	const stub: SubcommandDef = { description: "stub", result: true, run };
	return {
		exits,
		writeResult,
		cli: {
			checkRuntime: () => ({ ok: true, message: "" }),
			claimStdout: () => () => {},
			defaultCommand: ["create", stub] as const,
			error: vi.fn(),
			exit: vi.fn(),
			getSubcommand: () => stub,
			isTerminal: () => true,
			log: vi.fn(),
			onExit: (listener: (code: number) => void) => {
				exits.push(listener);
			},
			printHelp: vi.fn(),
			setExitCode: vi.fn(),
			writeResult,
		},
	};
}

describe("--json at the entry point", () => {
	it("writes one envelope when the process exits", async () => {
		const test = jsonCli(async () => {
			recordChanges({
				written: ["packages/db/package.json"],
				removed: [],
				moved: [],
			});

			succeed("We added Drizzle.");
		});

		await runCli(["add", "drizzle", "--json"], test.cli);
		for (const exit of test.exits) exit(0);

		expect(test.writeResult).toHaveBeenCalledOnce();
		expect(JSON.parse(test.writeResult.mock.calls[0]?.[0])).toMatchObject({
			command: "add",
			status: "done",
			written: ["packages/db/package.json"],
			message: "We added Drizzle.",
		});
	});

	it("still writes an error envelope when the flags don't parse", async () => {
		const test = jsonCli(async () => {});

		await runCli(["add", "--json", "--name"], test.cli);
		for (const exit of test.exits) exit(1);

		expect(JSON.parse(test.writeResult.mock.calls[0]?.[0])).toMatchObject({
			command: "add",
			status: "error",
			message:
				"--name needs a value. Run forge --help to see the available flags.",
		});
	});
});

describe("refusal envelope", () => {
	it("reports each refused file with its reason and the flags that resolve it, in order", () => {
		const refused = new ApplyRefused({
			path: "managed files",
			message: "Refused.",
			preflight: {
				conflicts: [
					{
						base: "tsc",
						forge: "tsc -b",
						label: "package.json -> scripts.build",
						resolvedBy: ["user", "forge"],
						user: "tsc --watch",
					},
				],
				refusals: [
					{
						path: "turbo.json",
						reason: "managed-file-modified",
						operation: "write",
						resolvedBy: ["user", "forge"],
					},
					{
						path: "old.txt",
						reason: "unmanaged-file-exists",
						operation: "removal",
						resolvedBy: ["forge"],
					},
				],
				hasConflicts: true,
				hasManagedRefusals: true,
				hasManagedRemovals: false,
				hasUnmanagedRefusals: true,
				hasUnmanagedRemovals: true,
			},
		});

		const context = runContext();
		context.report.ending = {
			status: "refused",
			message: "Refused.",
			conflicts: conflictsOf(refused),
			refusals: refusalsOf(refused),
		};

		const envelope = resultEnvelope("update", context, 2);
		expect(envelope.status).toBe("refused");
		expect(JSON.stringify(envelope.refusals)).toBe(
			JSON.stringify([
				{
					path: "turbo.json",
					reason: "managed-file-modified",
					resolvedBy: ["--keep-user", "--accept-forge"],
				},
				{
					path: "old.txt",
					reason: "unmanaged-file-exists",
					resolvedBy: ["--accept-forge"],
				},
			]),
		);

		expect(envelope.conflicts).toEqual([
			{
				path: "package.json",
				key: "scripts.build",
				base: "tsc",
				user: "tsc --watch",
				forge: "tsc -b",
			},
		]);
	});
});
