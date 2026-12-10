import { join } from "node:path";
import { type Manifest, ManifestSchema } from "@ryuugg/core";
import { Schema } from "effect";
import { writeJson } from "./lifecycle-fixtures";

const adoptedVersions = [
	{
		name: "drizzle-orm",
		root: "packages/db",
		section: "dependencies",
		specifier: "1.0.0-rc.4",
		version: "1.0.0-rc.4",
	},
	{
		name: "drizzle-kit",
		root: "packages/db",
		section: "devDependencies",
		specifier: "0.31.0",
		version: "0.31.0",
	},
	{
		name: "postgres",
		root: "packages/db",
		section: "dependencies",
		specifier: "3.4.7",
		version: "3.4.7",
	},
];

export async function writeAdoptedProject(directory: string) {
	const manifest = {
		config: {
			database: "sqlite",
			orm: "drizzle",
			packageManager: "pnpm",
			slug: "acme",
		},
		installs: [
			{
				definitionId: "drizzle",
				targets: [{ kind: "module", moduleId: "abcde" }],
			},
		],
		modules: {
			abcde: {
				definitionIds: ["drizzle"],
				root: "packages/db",
			},
		},
	} satisfies Manifest;

	await writeJson(join(directory, ".forge/manifest.json"), {
		...Schema.encodeSync(ManifestSchema)(manifest),
		installs: manifest.installs.map((install) => ({
			...install,
			versions: adoptedVersions,
		})),
	});
}

export async function inDirectory<T>(directory: string, run: () => Promise<T>) {
	const previous = process.cwd();
	process.chdir(directory);
	try {
		return await run();
	} finally {
		process.chdir(previous);
	}
}
