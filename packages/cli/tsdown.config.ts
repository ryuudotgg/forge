import { defineConfig } from "tsdown";

const isDev = process.env.npm_lifecycle_event === "dev";

export default defineConfig({
	entry: ["./src/index.ts"],
	outDir: "dist",

	format: "esm",
	platform: "node",
	banner: ({ fileName }) =>
		fileName === "index.mjs" ? `':' //; exec node -- "$0" "$@"` : undefined,
	target: "esnext",

	clean: ["dist", "README.md", "templates"],
	dts: false,

	minify: !isDev,
	treeshake: true,

	deps: { onlyBundle: false },
	copy: { from: ["../../README.md", "../generators/templates"], to: "." },

	onSuccess: isDev ? "pnpm start" : undefined,
});
