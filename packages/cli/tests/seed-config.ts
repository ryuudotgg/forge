import { log } from "@clack/prompts";
import { CommandProbe } from "@ryuugg/core";
import { Effect, Layer, ManagedRuntime } from "effect";
import { vi } from "vitest";
import { runCreate } from "../src/commands/create";
import { runContext } from "../src/run";
import { cliLayer, withCliRuntime } from "../src/runtime";
import { inDirectory } from "./discovery-fixtures";

export async function seedFromConfig(
	workspaceRoot: string,
	versions: { readonly node: string; readonly pnpm: string },
) {
	const commands = Layer.succeed(CommandProbe, {
		readVersion(command) {
			if (command === "node" || command === "pnpm")
				return Effect.succeed(versions[command]);

			return Effect.die(new Error(`Unexpected Fixture Command: ${command}`));
		},
	});
	const context = runContext("apply", "default");

	await withCliRuntime(
		() =>
			inDirectory(workspaceRoot, async () => {
				using _exit = vi.spyOn(process, "exit").mockImplementation((code) => {
					throw new Error(
						context.report.ending?.message ?? `Fixture Exit: ${code}`,
					);
				});
				using _success = vi.spyOn(log, "success").mockImplementation(() => {});
				using _error = vi.spyOn(log, "error").mockImplementation(() => {});

				await runCreate({
					config: "forge.config.json",
					"no-install": true,
					"no-git": true,
				});
			}),
		ManagedRuntime.make(Layer.merge(cliLayer, commands)),
		context,
	);
}
