import { describe, expect, it } from "vitest";
import type { ForgeConfig } from "../src/config";
import {
	approvedBuilds,
	catalogGroupOf,
	catalogNames,
	versions,
} from "../src/versions";
import { readPnpmCatalog } from "../src/workspace/pnpm-workspace-file";
import { plannedProject } from "./planner-harness";

const minimal: ForgeConfig = {
	name: "tiny",
	slug: "tiny",
	platforms: ["web"],
	web: "nextjs",
};

const reference: ForgeConfig = {
	name: "acme",
	slug: "acme",
	platforms: ["web"],
	web: "tanstack-router",
	webName: "app",
	backend: "hono",
	rpc: "orpc",
	orm: "drizzle",
	database: "postgresql",
	authentication: "better-auth",
	authMethods: ["passkey", "email-otp"],
	authPlugins: ["organization"],
	emailProvider: "resend",
	style: "tailwind",
	linter: "oxc",
	addons: ["vitest", "github-ci", "lefthook", "commitlint"],
};

const configs = [
	{ name: "minimal", config: minimal, approvals: [] },
	{ name: "reference", config: reference, approvals: ["esbuild", "lefthook"] },
];

interface Declaration {
	readonly name: string;
	readonly specifier: string;
}

async function planned(config: ForgeConfig) {
	const plan = await plannedProject(config);
	const yaml = plan.writes.find(
		(write) => write.path === "pnpm-workspace.yaml",
	)?.content;

	if (yaml === undefined)
		throw new Error("Missing Workspace: pnpm-workspace.yaml");

	const declarations = plan.writes
		.filter((write) => write.path.endsWith("package.json"))
		.flatMap((write): ReadonlyArray<Declaration> => {
			const manifest: Record<string, unknown> = JSON.parse(write.content);
			return [
				"dependencies",
				"devDependencies",
				"peerDependencies",
				"optionalDependencies",
			].flatMap((block) => {
				const dependencies = manifest[block];
				return typeof dependencies === "object" && dependencies !== null
					? Object.entries(dependencies).map(([name, specifier]) => ({
							name,
							specifier: String(specifier),
						}))
					: [];
			});
		});

	return { declarations, yaml };
}

function allowBuilds(yaml: string): ReadonlyArray<string> {
	const start = yaml.indexOf("allowBuilds:\n");
	if (start === -1) return [];

	return yaml
		.slice(start + "allowBuilds:\n".length)
		.split("\n")
		.filter((line) => /^ {2}\S.*: true$/.test(line))
		.map((line) => line.trim().replace(/^"?([^"]+)"?: true$/, "$1"));
}

function catalogKey(catalog: string, name: string): string {
	return `${catalog}:${name}`;
}

describe.each(configs)(
	"dependency declarations for the $name config",
	({ config, approvals }) => {
		it.each(["flat", "scoped"] as const)(
			"pairs every %s catalog entry with a reference",
			async (catalogs) => {
				const { declarations, yaml } = await planned({ ...config, catalogs });
				const entries = new Set(
					readPnpmCatalog(yaml).map((entry) =>
						catalogKey(entry.catalog, entry.name),
					),
				);

				const references = new Set(
					declarations.flatMap(({ name, specifier }) =>
						specifier.startsWith("catalog:")
							? [catalogKey(specifier.slice("catalog:".length), name)]
							: [],
					),
				);

				expect(entries.size).toBeGreaterThan(0);
				expect([...entries].sort()).toEqual([...references].sort());
			},
		);

		it("approves only builds that a declared dependency brings", async () => {
			const { declarations, yaml } = await planned(config);
			const declared = new Set(declarations.map(({ name }) => name));

			expect(allowBuilds(yaml)).toEqual(approvals);
			expect(allowBuilds(yaml)).toEqual(approvedBuilds(declared));

			for (const name of allowBuilds(yaml))
				expect(
					declared.has(name) ||
						Object.values(versions).some(
							(entry) =>
								declared.has(entry.name) &&
								"builds" in entry &&
								entry.builds.some((build) => build === name),
						),
					name,
				).toBe(true);
		});

		it("writes one flat catalog when the config has no catalogs key", async () => {
			const { declarations, yaml } = await planned(config);

			expect(yaml).toContain("\ncatalog:\n");
			expect(yaml).not.toContain("\ncatalogs:\n");
			expect(
				declarations.filter(({ specifier }) =>
					specifier.startsWith("catalog:"),
				),
			).not.toHaveLength(0);

			for (const { name, specifier } of declarations)
				if (specifier.startsWith("catalog:"))
					expect(specifier, name).toBe("catalog:");
		});

		it("names each scoped catalog after the group of its packages", async () => {
			const { declarations, yaml } = await planned({
				...config,
				catalogs: "scoped",
			});

			expect(yaml).toContain("\ncatalogs:\n");
			expect(yaml).not.toContain("\ncatalog:\n");

			for (const entry of readPnpmCatalog(yaml)) {
				const group = catalogGroupOf(entry.name);
				expect(group, entry.name).toBeDefined();

				if (group !== undefined)
					expect(entry.catalog, entry.name).toBe(catalogNames[group]);
			}

			for (const { name, specifier } of declarations)
				if (specifier.startsWith("catalog:")) {
					const group = catalogGroupOf(name);
					expect(group, name).toBeDefined();

					if (group !== undefined)
						expect(specifier, name).toBe(`catalog:${catalogNames[group]}`);
				}
		});

		it("writes inline versions and no catalog when catalogs is none", async () => {
			const { declarations, yaml } = await planned({
				...config,
				catalogs: "none",
			});

			expect(readPnpmCatalog(yaml)).toEqual([]);
			expect(yaml).not.toMatch(/^catalogs?:/m);

			const flat = new Map(
				readPnpmCatalog((await planned(config)).yaml).map((entry) => [
					entry.name,
					entry.version,
				]),
			);

			expect(flat.size).toBeGreaterThan(0);

			for (const { name, specifier } of declarations) {
				expect(specifier, name).not.toMatch(/^catalog:/);
				if (flat.has(name)) expect(specifier, name).toBe(flat.get(name));
			}
		});
	},
);
