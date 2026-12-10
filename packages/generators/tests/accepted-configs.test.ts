import { isBuiltin } from "node:module";
import { dirname } from "node:path";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { type ForgeConfig, webFrameworks } from "../src";
import { plannedProject } from "./planner-harness";

type Plan = Awaited<ReturnType<typeof plannedProject>>;

const packageJsonSchema = Schema.Struct({
	name: Schema.optional(Schema.String),
	dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
	devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
	peerDependencies: Schema.optional(
		Schema.Record(Schema.String, Schema.String),
	),
	optionalDependencies: Schema.optional(
		Schema.Record(Schema.String, Schema.String),
	),
	scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

type PackageJson = typeof packageJsonSchema.Type;

const referenceConfig = {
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
} as const satisfies ForgeConfig;

const tailwindPackage = /^(tailwindcss|tw-animate-css|@tailwindcss\/.+)$/;

const checkedConfigFile =
	/(\.css|(^|\/)postcss\.config\.[cm]?[jt]s|(^|\/)vite\.config\.[cm]?[jt]s)$/;

function packageJsonAt(plan: Plan, path: string): PackageJson {
	const write = plan.writes.find((entry) => entry.path === path);
	if (write === undefined) throw new Error(`Missing Write: ${path}`);
	return Schema.decodeUnknownSync(packageJsonSchema)(JSON.parse(write.content));
}

function importedSpecifiers(content: string): string[] {
	const patterns = [
		/@(?:import|plugin|reference)\s+(?:url\()?["']([^"']+)["']/g,
		/(?:^|\n)\s*(?:import|export)\s+(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/g,
	];

	const postcssPlugins = [...content.matchAll(/plugins:\s*\{([^}]*)\}/g)]
		.flatMap((block) => [
			...(block[1] ?? "").matchAll(/["']?([@\w./-]+)["']?\s*:/g),
		])
		.flatMap((match) => (match[1] === undefined ? [] : [match[1]]));

	return [
		...patterns.flatMap((pattern) =>
			[...content.matchAll(pattern)].flatMap((match) =>
				match[1] === undefined ? [] : [match[1]],
			),
		),
		...postcssPlugins,
	];
}

function packageName(specifier: string): string | undefined {
	const bare = specifier.split("?")[0] ?? specifier;
	if (/^[./#~]/.test(bare) || bare.startsWith("@/") || isBuiltin(bare))
		return undefined;

	const segments = bare.split("/");
	return bare.startsWith("@")
		? segments.slice(0, 2).join("/")
		: (segments[0] ?? bare);
}

function owningPackageJson(plan: Plan, path: string): string {
	const manifests = new Set(
		plan.writes
			.map((write) => write.path)
			.filter((entry) => entry.endsWith("package.json")),
	);

	for (let directory = dirname(path); ; directory = dirname(directory)) {
		const candidate =
			directory === "." ? "package.json" : `${directory}/package.json`;

		if (manifests.has(candidate)) return candidate;
		if (directory === ".") throw new Error(`Missing Package: ${path}`);
	}
}

function undeclaredImports(plan: Plan): string[] {
	return plan.writes
		.filter((write) => checkedConfigFile.test(write.path))
		.flatMap((write) => {
			const manifestPath = owningPackageJson(plan, write.path);
			const manifest = packageJsonAt(plan, manifestPath);
			const declared = new Set([
				...(manifest.name === undefined ? [] : [manifest.name]),
				...Object.keys(manifest.dependencies ?? {}),
				...Object.keys(manifest.devDependencies ?? {}),
				...Object.keys(manifest.peerDependencies ?? {}),
				...Object.keys(manifest.optionalDependencies ?? {}),
			]);

			return importedSpecifiers(write.content).flatMap((specifier) => {
				const name = packageName(specifier);
				return name === undefined || declared.has(name)
					? []
					: [`${write.path} imports ${name}, ${manifestPath} lacks it`];
			});
		});
}

describe("accepted configs", () => {
	describe.each(webFrameworks.ids)("%s", (web) => {
		const backend = web === "tanstack-router" ? undefined : "self";

		it("declares every stylesheet, PostCSS and Vite import with Tailwind", async () => {
			const plan = await plannedProject({
				slug: "tiny",
				platforms: ["web"],
				web,
				backend,
				style: "tailwind",
			});

			expect(undeclaredImports(plan)).toEqual([]);
			expect(
				plan.writes.some((write) => write.path === "packages/ui/package.json"),
			).toBe(true);
		});

		it("writes no UI package and no Tailwind import without a style", async () => {
			const plan = await plannedProject({
				slug: "tiny",
				platforms: ["web"],
				web,
				backend,
			});

			expect(undeclaredImports(plan)).toEqual([]);
			expect(
				plan.writes.filter((write) => write.path.startsWith("packages/ui/")),
			).toEqual([]);

			expect(
				Object.values(plan.manifest.modules).map((module) => module.root),
			).not.toContain("packages/ui");

			expect(
				plan.writes.flatMap((write) =>
					importedSpecifiers(write.content)
						.map(packageName)
						.filter(
							(name) =>
								name !== undefined &&
								(tailwindPackage.test(name) || name === "@tiny/ui"),
						)
						.map((name) => `${write.path} imports ${name}`),
				),
			).toEqual([]);

			expect(
				plan.writes
					.filter((write) => write.path.endsWith("package.json"))
					.flatMap((write) => {
						const manifest = packageJsonAt(plan, write.path);
						return [
							...Object.keys(manifest.dependencies ?? {}),
							...Object.keys(manifest.devDependencies ?? {}),
							...Object.keys(manifest.peerDependencies ?? {}),
							...Object.keys(manifest.optionalDependencies ?? {}),
						]
							.filter(
								(name) => tailwindPackage.test(name) || name === "@tiny/ui",
							)
							.map((name) => `${write.path} declares ${name}`);
					}),
			).toEqual([]);
		});
	});

	describe("database wiring", () => {
		it("wires the database to the standalone API host only", async () => {
			const plan = await plannedProject(referenceConfig);
			const app = packageJsonAt(plan, "apps/app/package.json");
			const server = packageJsonAt(plan, "apps/server/package.json");

			expect(app.dependencies).not.toHaveProperty("@acme/db");
			expect(
				Object.keys(app.scripts ?? {}).filter((name) => name.startsWith("db:")),
			).toEqual([]);

			expect(server.dependencies).toHaveProperty("@acme/db", "workspace:*");
			expect(
				Object.keys(server.scripts ?? {})
					.filter((name) => name.startsWith("db:"))
					.sort(),
			).toEqual(["db:generate", "db:migrate", "db:push", "db:studio"]);
		});

		it("keeps the database on a web app that hosts the API", async () => {
			const { backend: _backend, ...selfHosted } = referenceConfig;
			const plan = await plannedProject({
				...selfHosted,
				web: "tanstack-start",
			});

			const app = packageJsonAt(plan, "apps/app/package.json");

			expect(app.dependencies).toHaveProperty("@acme/db", "workspace:*");
			expect(
				Object.keys(app.scripts ?? {})
					.filter((name) => name.startsWith("db:"))
					.sort(),
			).toEqual(["db:generate", "db:migrate", "db:push", "db:studio"]);

			expect(
				plan.writes.some((write) => write.path === "apps/server/package.json"),
			).toBe(false);
		});
	});
});
