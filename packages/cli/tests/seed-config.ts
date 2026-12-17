import { CommandProbe } from "@ryuugg/core";
import { Effect, Layer, ManagedRuntime } from "effect";
import { readConfigRecord } from "../src/config/input";
import { orchestrate } from "../src/orchestrator";
import { runContext } from "../src/run";
import { cliLayer, withCliRuntime } from "../src/runtime";
import { steps } from "../src/steps";
import generate from "../src/steps/generate";
import type { Step } from "../src/steps/types";

export async function seedFromConfig(
	directory: string,
	input: Record<string, unknown>,
	pnpm: string,
) {
	const commands = Layer.succeed(CommandProbe, {
		readVersion(command) {
			if (command === "node") return Effect.succeed(process.versions.node);
			if (command === "pnpm") return Effect.succeed(pnpm);
			return Effect.die(new Error(`Unexpected Fixture Command: ${command}`));
		},
	});

	const create: Step = {
		...generate,
		execute: (config) => generate.execute({ ...config, path: directory }),
	};
	const setup = steps.filter(
		(step) =>
			step.id !== "path" && step.group !== "generate" && step.group !== "outro",
	);

	await withCliRuntime(
		() => orchestrate([...setup, create], readConfigRecord(input)),
		ManagedRuntime.make(Layer.merge(cliLayer, commands)),
		runContext("apply", "default"),
	);
}
