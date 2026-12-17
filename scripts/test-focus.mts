import { existsSync } from "node:fs";
import { posix, resolve, sep } from "node:path";
import { createVitest } from "vitest/node";

const repo = resolve(import.meta.dirname, "..");
const alias = {
	"@ryuugg/core": resolve(repo, "packages/core/src/index.ts"),
	"@ryuugg/generators": resolve(repo, "packages/generators/src/index.ts"),
};

function packageRoot(file: string) {
	const root = /^(packages\/(?:cli|core|generators))\/tests\//.exec(file)?.[1];
	if (
		!root ||
		file !== posix.normalize(file) ||
		file.includes("\\") ||
		file.endsWith("/")
	)
		throw new Error(`Unsupported Test Path: ${file}`);

	if (!existsSync(resolve(repo, file)))
		throw new Error(`Test Not Found: ${file}`);

	return resolve(repo, root);
}

async function runPackage(root: string, files: string[]) {
	process.chdir(root);
	const vitest = await createVitest({
		alias,
		reporters: ["verbose"],
		watch: false,
	});

	try {
		await vitest.standalone();
		const specs = files.flatMap((file) => {
			const moduleId = resolve(repo, file).replaceAll(sep, "/");
			const matches = vitest.getModuleSpecifications(moduleId);
			if (!matches.length) throw new Error(`Test Not Found: ${file}`);

			return matches;
		});

		await vitest.runTestSpecifications(specs);
	} finally {
		await vitest.close();
		process.chdir(repo);
	}
}

const files = new Set(
	process.argv.slice(2).map((path) => path.replace(/^\.\//, "")),
);

if (!files.size)
	throw new Error("Missing Test Path: pnpm test:focus <test-file>...");

process.env.TEST = "true";
process.env.VITEST = "true";
process.env.NODE_ENV ??= "test";

for (const [root, paths] of Map.groupBy(files, packageRoot))
	await runPackage(root, paths);
