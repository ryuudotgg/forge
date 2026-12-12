import type { CreateKey } from "@ryuugg/generators";
import { describe, expect, it, vi } from "vitest";
import type { GivenConfig } from "../src/config/input";
import { orchestrate } from "../src/orchestrator";
import type { PartialConfig, Step } from "../src/steps/types";
import { SKIP } from "../src/steps/types";

function makeStep(step: Pick<Step, "id" | "configKey"> & Partial<Step>): Step {
	return {
		group: "project",
		shouldRun: () => true,
		execute: async () => undefined,
		...step,
	};
}

function given(
	values: PartialConfig,
	nones: ReadonlyArray<CreateKey> = [],
): GivenConfig {
	return { values, nones: new Set(nones) };
}

describe("orchestrate", () => {
	it("skips steps whose shouldRun returns false", async () => {
		const execute = vi.fn(async () => "oxc");
		const step = makeStep({
			id: "linter",
			configKey: "linter",
			shouldRun: () => false,
			execute,
		});

		const config = await orchestrate([step], given({}));

		expect(execute).not.toHaveBeenCalled();
		expect(config).not.toHaveProperty("linter");
	});

	it("awaits a step's validate hook instead of asking when the key is given", async () => {
		const validate = vi.fn(async () => undefined);
		const execute = vi.fn(async () => "oxc");
		const step = makeStep({
			id: "linter",
			configKey: "linter",
			validate,
			execute,
		});

		const config = await orchestrate([step], given({ linter: "biome" }));

		expect(validate).toHaveBeenCalledWith("biome", { linter: "biome" });
		expect(execute).not.toHaveBeenCalled();
		expect(config.linter).toBe("biome");
	});

	it("treats a key given as none as answered and keeps it absent", async () => {
		const validate = vi.fn(async () => undefined);
		const execute = vi.fn(async () => "biome");
		const step = makeStep({
			id: "linter",
			configKey: "linter",
			validate,
			execute,
		});

		const config = await orchestrate([step], given({}, ["linter"]));

		expect(execute).not.toHaveBeenCalled();
		expect(validate).not.toHaveBeenCalled();
		expect(config).not.toHaveProperty("linter");
	});

	it("asks for a missing key and stores the decoded answer", async () => {
		const validate = vi.fn(async () => undefined);
		const step = makeStep({
			id: "linter",
			configKey: "linter",
			validate,
			execute: async () => "oxc",
		});

		const config = await orchestrate([step], given({}));

		expect(validate).not.toHaveBeenCalled();
		expect(config.linter).toBe("oxc");
	});

	it("refuses an answer the schema rejects", async () => {
		const step = makeStep({
			id: "linter",
			configKey: "linter",
			execute: async () => "nope",
		});

		await expect(orchestrate([step], given({}))).rejects.toThrow(
			"Invalid Configuration:",
		);
	});

	it("skips a step whose answers are all given and runs it when one is missing", async () => {
		const execute = vi.fn(async () => ({ name: "Acme", slug: "acme" }));
		const step = makeStep({
			id: "name",
			configKey: null,
			answers: ["name", "slug"],
			execute,
		});

		await orchestrate([step], given({ name: "Acme", slug: "acme" }));
		expect(execute).not.toHaveBeenCalled();

		const config = await orchestrate([step], given({ name: "Acme" }));
		expect(execute).toHaveBeenCalledTimes(1);
		expect(config).toMatchObject({ name: "Acme", slug: "acme" });
	});

	it("leaves the config untouched when a step returns SKIP or undefined", async () => {
		const steps = [
			makeStep({
				id: "linter",
				configKey: "linter",
				execute: async () => SKIP,
			}),
			makeStep({ id: "rpc", configKey: "rpc", execute: async () => undefined }),
		];

		const config = await orchestrate(steps, given({}));

		expect(config).not.toHaveProperty("linter");
		expect(config).not.toHaveProperty("rpc");
	});

	it("refuses an invalid config before a side-effecting step runs", async () => {
		const generate = vi.fn(async () => undefined);
		const steps = [
			makeStep({ id: "generate", configKey: null, execute: generate }),
		];

		await expect(
			orchestrate(steps, given({ webName: "web", path: "./x" })),
		).rejects.toThrow(
			"Invalid Configuration:\n  A web app name needs a web framework.",
		);

		expect(generate).not.toHaveBeenCalled();
	});

	it("returns the decoded config after side-effecting steps run", async () => {
		const generate = vi.fn(async () => undefined);
		const steps = [
			makeStep({ id: "generate", configKey: null, execute: generate }),
		];

		await expect(
			orchestrate(steps, given({ path: "./apps/web" })),
		).resolves.toEqual({ path: "./apps/web" });

		expect(generate).toHaveBeenCalledTimes(1);
	});
});
