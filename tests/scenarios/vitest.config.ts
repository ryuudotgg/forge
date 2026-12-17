import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { SmokeSequencer } from "./src/utils/smoke-sequencer.ts";

const DEFAULT_SCENARIO_TIMEOUT = 30_000;

export default defineConfig({
	test: {
		environment: "node",
		maxWorkers: Math.min(
			process.env.FORGE_SMOKE ? 8 : 12,
			availableParallelism(),
		),
		globalSetup: ["./src/utils/global-setup.ts"],
		hookTimeout: DEFAULT_SCENARIO_TIMEOUT,
		include: ["src/scenarios/**/*.test.ts", "src/scenarios/**/*.smoke.test.ts"],
		sequence: { sequencer: SmokeSequencer },
		testTimeout: DEFAULT_SCENARIO_TIMEOUT,
	},
});
