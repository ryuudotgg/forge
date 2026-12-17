import { availableParallelism } from "node:os";
import { configDefaults, defineConfig } from "vitest/config";

const isolated = ["tests/email.test.ts", "tests/rpc-providers.test.ts"];

export default defineConfig({
	test: {
		environment: "node",
		maxWorkers: Math.min(6, availableParallelism()),
		projects: [
			{
				extends: true,
				test: {
					name: "generators",
					include: ["tests/**/*.test.ts"],
					exclude: [...configDefaults.exclude, ...isolated],
					isolate: false,
					restoreMocks: true,
					unstubEnvs: true,
				},
			},
			{ extends: true, test: { name: "module-mocks", include: isolated } },
		],
		coverage: {
			include: ["src/**"],
			reporter: ["text", "json-summary", "json"],
		},
	},
});
