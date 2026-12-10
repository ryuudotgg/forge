import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { options } from "../src/cli";
import { subcommands } from "../src/commands/registry";
import { printHelp } from "../src/utils/help";

const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
function stripAnsi(text: string): string {
	return text.replace(ansiPattern, "");
}

function captureHelp(): string[] {
	let output = "";
	const writeSpy = vi
		.spyOn(process.stdout, "write")
		.mockImplementation((chunk) => {
			output += String(chunk);
			return true;
		});

	try {
		printHelp();
		return stripAnsi(output).split("\n").slice(0, -1);
	} finally {
		writeSpy.mockRestore();
	}
}

describe("printHelp", () => {
	it("renders the exact non-TTY help layout", () => {
		expect(captureHelp().join("\n")).toBe(
			[
				"",
				"  Usage: forge [command] [options]",
				"",
				"  Commands",
				"    forge [create]                     Forge a new project from a framework, template, and addons.",
				"    forge update                       Reconcile your installed addons and templates.",
				"    forge list [query]                 Browse the Forge catalog.",
				"    forge info <id>                    Show details for a catalog entry.",
				"    forge add [addon-id]               Add an addon to your project.",
				"    forge remove [addon-id]            Remove an addon from your project.",
				"",
				"  Global options",
				"    -h, --help                         You're looking at it!",
				"    -v, --version                      Returns the current version of Forge.",
				"",
				"  forge [create] options",
				"    -c, --config <value>               Use a JSON Config File.",
				"    -p, --preset <value>               Start from a named preset configuration.",
				"        --no-install                   Do not install dependencies.",
				"        --no-git                       Do not initialize a Git repository.",
				"        --name <value>                 A name for the project.",
				"        --path <value>                 Where you want the project to be created.",
				"        --runtime <value>              Node.js · Bun (soon) · Deno (soon)",
				"        --package-manager <value>      pnpm · npm · Yarn · Bun",
				"        --catalogs <value>             Flat · Scoped · None",
				"        --linter <value>               Biome · Oxc · ESLint + Prettier (soon)",
				"        --web <value>                  Repeat per app: framework, name=framework, or name=framework+client.",
				"                                       Next.js · React Router · TanStack Router · TanStack Start",
				"        --web-name <value>             Name the primary web app. Defaults to web.",
				"        --desktop <value> (soon)       Electron · Tauri",
				"        --mobile <value>               Expo · React Native (soon)",
				"        --backend <value>              Same app · Convex (soon) · Hono · Elysia (soon) · µWebSockets (soon) · Fastify · Express",
				"        --rpc <value>                  tRPC · oRPC",
				"        --database <value>             MySQL · PostgreSQL · SQLite",
				"        --orm <value>                  Drizzle ORM · Prisma",
				"        --auth <value>                 Better Auth · Auth.js (soon) · WorkOS (soon) · Clerk (soon)",
				"        --email <value>                Resend · Postmark · SMTP",
				"        --database-provider <value>    PlanetScale · Neon · Nile · Supabase · Prisma Postgres · Turso",
				"        --style <value>                Tailwind CSS · UnoCSS (soon)",
				"        --native-style <value>         NativeWind · Tamagui (soon) · Unistyles (soon)",
				"",
				"  forge list/info options",
				"        --kind <value>                 Filter the catalog by addon, framework, or template.",
				"        --json                         Print stable version 1 JSON; fields are added only.",
				"",
				"  forge add/remove/update options",
				"        --keep-user                    Keep your values when resolving conflicts.",
				"        --accept-forge                 Take Forge's values when resolving conflicts.",
				"        --yes                          Don't ask which web app you mean, and stop when Forge needs a name.",
				"",
				"  forge add <framework> options",
				"        --name <value>                 Name the secondary web app to add.",
				"        --client                       Mark the new secondary web app as an API client.",
				"",
				"  Examples",
				"    forge list auth",
				"    forge info drizzle",
				"    forge add trpc",
				"    forge create --web tanstack-router --web admin=nextjs+client",
				"",
			]
				.map((line) => (line.length === 0 ? "│" : `│  ${line}`))
				.join("\n"),
		);
	});

	it("documents every option as a long flag", () => {
		const output = captureHelp().join("\n");
		for (const key of Object.keys(options).filter((key) => key !== "dry-run"))
			expect(output).toContain(`--${key}`);

		expect(output).not.toContain("--dry-run");
	});

	it("aligns the description column across commands and flags", () => {
		const lines = captureHelp();

		const descriptions = [
			"Add an addon to your project.",
			"Reconcile your installed addons and templates.",
			"Use a JSON Config File.",
			"Do not initialize a Git repository.",
			"pnpm · npm · Yarn · Bun",
			"PlanetScale · Neon · Nile · Supabase · Prisma Postgres · Turso",
			"NativeWind · Tamagui (soon) · Unistyles (soon)",
		];

		const columns = descriptions.map((description) => {
			const line = lines.find((entry) => entry.includes(description));
			expect(line).toBeDefined();
			return line?.indexOf(description);
		});

		expect(new Set(columns).size).toBe(1);
	});

	it("documents --name and --client only for forge add", () => {
		const lines = captureHelp();
		const sectionOf = (flag: string) =>
			lines
				.slice(
					0,
					lines.findIndex((line) => line.includes(flag)),
				)
				.findLast((line) => line.trim().endsWith("options"))
				?.trim();

		expect(lines.filter((line) => line.includes("--client"))).toHaveLength(1);
		expect(sectionOf("--client")).toBe("│    forge add <framework> options");
		expect(sectionOf("Name the secondary web app")).toBe(
			"│    forge add <framework> options",
		);

		expect(lines.join("\n")).not.toContain(
			"forge add/remove/update options\n│          --name",
		);
	});

	it("derives choice hints with availability markers", () => {
		const output = captureHelp().join("\n");

		expect(output).toContain("Node.js · Bun (soon) · Deno (soon)");
		expect(output).toContain("Same app · Convex (soon) · Hono");
		expect(output).toContain("PlanetScale · Neon · Nile · Supabase");
	});

	it("lists the registry's commands in the README and offers no adoption", () => {
		const readme = readFileSync(
			new URL("../../../README.md", import.meta.url),
			"utf-8",
		);

		const table = readme.split("### Commands\n")[1]?.split("\n### ")[0];
		const documented = Array.from(
			table?.matchAll(/^\| `forge(?:` \(`| )(\w+)/gm) ?? [],
			(match) => match[1],
		);

		expect(new Set(documented)).toEqual(new Set(Object.keys(subcommands)));
		expect(documented).toHaveLength(Object.keys(subcommands).length);

		for (const text of [readme, captureHelp().join("\n")])
			for (const pattern of [/\bforge init\b/, /--reconcile/, /\badopt/i])
				expect(text).not.toMatch(pattern);
	});
});
