import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		environment: "node",
		isolate: false,
		restoreMocks: true,
		maxWorkers: Math.min(4, availableParallelism()),
		include: ["tests/**/*.test.ts"],
		coverage: {
			include: ["src/**"],
			reporter: ["text", "json-summary", "json"],
		},
	},
});
