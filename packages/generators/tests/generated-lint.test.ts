import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { authMethods, type ForgeConfig, webFrameworks } from "../src";
import { plannedProject } from "./planner-harness";

const resolve = createRequire(import.meta.url).resolve;

const bin = (name: string) =>
	join(dirname(resolve(`${name}/package.json`)), "bin", basename(name));

const tools = {
	biome: bin("@biomejs/biome"),
	oxlint: bin("oxlint"),
	oxfmt: bin("oxfmt"),
};

const singleThreaded = { ...process.env, RAYON_NUM_THREADS: "1" };

const checks = {
	biome: [[tools.biome, "check", ".", "--error-on-warnings"]],
	oxc: [
		[tools.oxlint, "--deny-warnings"],
		[tools.oxfmt, "--check"],
	],
} as const;

function meisaiConfig(slug: string, linter: "biome" | "oxc"): ForgeConfig {
	return {
		authentication: "better-auth",
		authMethods: ["passkey", "email-otp"],
		authPlugins: ["polar"],
		backend: "hono",
		database: "sqlite",
		emailProvider: "resend",
		linter,
		name: slug,
		orm: "drizzle",
		packageManager: "pnpm",
		platforms: ["web"],
		rpc: "trpc",
		runtime: "Node.js",
		slug,
		style: "tailwind",
		web: "nextjs",
		webApps: [{ name: "site", framework: "nextjs" }],
	};
}

async function writeProject(config: ForgeConfig) {
	const plan = await plannedProject(config, { node: process.versions.node });
	const root = await mkdtemp(join(tmpdir(), "forge-generated-lint-"));
	for (const write of plan.writes) {
		const path = join(root, write.path);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, write.content);
	}

	return root;
}

async function expectLintClean(config: ForgeConfig, linter: "biome" | "oxc") {
	const root = await writeProject(config);
	try {
		for (const [command, ...args] of checks[linter]) {
			const result = spawnSync(process.execPath, [command, ...args], {
				cwd: root,
				encoding: "utf-8",
				env: singleThreaded,
			});

			expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
		}
	} finally {
		await rm(root, { force: true, recursive: true });
	}
}

describe("generated lint", () => {
	const linters: ReadonlyArray<"biome" | "oxc"> = ["biome", "oxc"];
	it.each(linters)("passes %s with a Cloudflare Worker", async (linter) => {
		await expectLintClean(
			{
				web: "tanstack-router",
				backend: "hono",
				addons: ["cloudflare-api"],
				linter,
				packageManager: "pnpm",
				name: "edge",
				slug: "edge",
			},
			linter,
		);
	});

	it.each([
		{ linter: "biome", rpc: "trpc", web: "nextjs" },
		{ linter: "oxc", rpc: "trpc", web: "nextjs" },
		{ linter: "biome", rpc: "orpc", web: "tanstack-start" },
		{ linter: "oxc", rpc: "orpc", web: "nextjs" },
	] as const)(
		"passes $linter with long imports and headings on $web with $rpc",
		async ({ linter, rpc, web }) => {
			const slug = "customer-platform-integration";
			await expectLintClean(
				{
					authentication: "better-auth",
					authMethods: ["email-password"],
					backend: "self",
					database: "sqlite",
					linter,
					name: slug,
					orm: "drizzle",
					packageManager: "pnpm",
					rpc,
					slug,
					web,
				},
				linter,
			);
		},
	);

	it.each(["biome", "oxc"] as const)(
		"passes %s with WorkOS and production checks",
		async (linter) => {
			await expectLintClean(
				{
					authentication: "workos",
					web: "nextjs",
					backend: "self",
					addons: ["production-check"],
					linter,
					packageManager: "pnpm",
					name: "hosted",
					slug: "hosted",
				},
				linter,
			);
		},
	);

	it.each([
		{ slug: "meisai", linter: "biome" },
		{ slug: "meisai", linter: "oxc" },
		{ slug: "hono-api", linter: "biome" },
		{ slug: "hono-api", linter: "oxc" },
		{ slug: "trpc", linter: "biome" },
		{ slug: "trpc", linter: "oxc" },
	] as const)(
		"passes $linter as generated for the $slug Hono project",
		async ({ slug, linter }) => {
			await expectLintClean(meisaiConfig(slug, linter), linter);
		},
		60_000,
	);

	it.each(
		webFrameworks.ids.flatMap((web) =>
			(["biome", "oxc"] as const).map((linter) => ({ web, linter })),
		),
	)(
		"passes $linter as generated for an unstyled $web project",
		async ({ web, linter }) => {
			await expectLintClean(
				{
					linter,
					name: "tiny",
					packageManager: "pnpm",
					platforms: ["web"],
					runtime: "Node.js",
					slug: "tiny",
					web,
				},
				linter,
			);
		},
		60_000,
	);

	it.each([
		{
			web: "nextjs",
			linter: "biome",
			rpc: "orpc",
			style: "tailwind",
			plugins: ["two-factor"],
			methods: ["email-password", "google", "apple", "passkey"],
		},
		{
			web: "nextjs",
			linter: "oxc",
			rpc: "orpc",
			style: "tailwind",
			plugins: ["two-factor"],
			methods: ["email-password", "google", "apple", "passkey"],
		},
		{
			web: "tanstack-router",
			linter: "biome",
			rpc: "trpc",
			style: "tailwind",
			plugins: ["two-factor"],
			methods: ["email-password", "google", "apple", "passkey"],
		},
		{
			web: "tanstack-router",
			linter: "oxc",
			rpc: "trpc",
			style: "tailwind",
			plugins: ["two-factor"],
			methods: ["email-password", "google", "apple", "passkey"],
		},
		{
			web: "react-router",
			linter: "biome",
			rpc: "orpc",
			style: "none",
			plugins: [],
			methods: authMethods.ids,
		},
		{
			web: "react-router",
			linter: "oxc",
			rpc: "orpc",
			style: "none",
			plugins: [],
			methods: authMethods.ids,
		},
		{
			web: "tanstack-start",
			linter: "biome",
			rpc: "trpc",
			style: "none",
			plugins: [],
			methods: authMethods.ids,
		},
		{
			web: "tanstack-start",
			linter: "oxc",
			rpc: "trpc",
			style: "none",
			plugins: [],
			methods: authMethods.ids,
		},
		{
			web: "nextjs",
			linter: "biome",
			rpc: "trpc",
			style: "tailwind",
			plugins: [],
			methods: ["email-otp", "passkey"],
		},
		{
			web: "nextjs",
			linter: "oxc",
			rpc: "trpc",
			style: "none",
			plugins: [],
			methods: ["email-otp", "passkey"],
		},
		{
			web: "react-router",
			linter: "biome",
			rpc: "orpc",
			style: "none",
			plugins: [],
			methods: ["google", "apple"],
		},
		{
			web: "react-router",
			linter: "oxc",
			rpc: "orpc",
			style: "tailwind",
			plugins: [],
			methods: ["google", "apple"],
		},
		{
			web: "tanstack-start",
			linter: "biome",
			rpc: "orpc",
			style: "tailwind",
			plugins: [],
			methods: ["magic-link"],
		},
		{
			web: "tanstack-start",
			linter: "oxc",
			rpc: "orpc",
			style: "none",
			plugins: [],
			methods: ["magic-link"],
		},
	] as const)(
		"passes $linter with $methods sign in methods, $plugins plugins, $style style and $rpc on a $web project",
		async ({ web, linter, rpc, style, methods, plugins }) => {
			await expectLintClean(
				{
					authentication: "better-auth",
					authMethods: [...methods],
					authPlugins: [...plugins],
					...(web === "tanstack-router"
						? { addons: ["production-check"], backend: "hono" }
						: {}),
					database: "sqlite",
					emailProvider: "resend",
					linter,
					name: "acme",
					orm: "drizzle",
					packageManager: "pnpm",
					platforms: ["web"],
					rpc,
					runtime: "Node.js",
					slug: "acme",
					...(style === "none" ? {} : { style }),
					web,
				},
				linter,
			);
		},
		60_000,
	);
});
