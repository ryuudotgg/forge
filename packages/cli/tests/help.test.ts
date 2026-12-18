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
				"    forge init                         Map existing Next.js and Hono packages in a pnpm workspace.",
				"    forge update                       Reconcile your installed addons and templates.",
				"    forge list [query]                 Browse the Forge catalog.",
				"    forge info <id>                    Show details for a catalog entry.",
				"    forge inspect [path]               Show who contributes to a file and how Forge handles edits.",
				"    forge detach <path>                Permanently stop managing one generated file.",
				"    forge doctor                       Check the local project setup and suggest fixes.",
				"    forge add [addon-id]               Add an addon to your project.",
				"    forge schema                       Print the create config as a JSON Schema.",
				"    forge remove [addon-id]            Remove an addon from your project.",
				"",
				"  Global options",
				"    -h, --help                         You're looking at it!",
				"    -v, --version                      Returns the current version of Forge.",
				"",
				"  forge [create] options",
				"    -c, --config <value>               Use a JSON Config File.",
				"        --name <value>                 A name for the project.",
				"        --path <value>                 Where you want the project to be created.",
				"        --runtime <value>              Node.js · Bun (soon) · Deno (soon)",
				"        --package-manager <value>      pnpm · npm · Yarn · Bun",
				"        --catalogs <value>             Flat · Scoped · None",
				"        --linter <value>               Biome · Oxc · ESLint + Prettier (soon) · None",
				"        --web <value>                  Repeat per app: framework, name=framework, or name=framework+client.",
				"                                       Next.js · React Router · TanStack Router · TanStack Start",
				"        --web-name <value>             Name the primary web app. Defaults to web.",
				"        --desktop <value> (soon)       Electron · Tauri",
				"        --mobile <value>               Expo · React Native (soon)",
				"        --backend <value>              Same app · Convex (soon) · Hono · Elysia · µWebSockets (soon) · Fastify · Express · None",
				"        --rpc <value>                  tRPC · oRPC · None",
				"        --database <value>             MySQL · PostgreSQL · SQLite · None",
				"        --orm <value>                  Drizzle ORM · Prisma · None",
				"        --database-provider <value>    PlanetScale · Neon · Nile · Supabase · Prisma Postgres · Turso · None",
				"        --auth <value>                 Better Auth · Auth.js (soon) · WorkOS · Clerk (soon) · None",
				"        --style <value>                Tailwind CSS · UnoCSS (soon) · None",
				"        --native-style <value>         NativeWind · Tamagui (soon) · Unistyles (soon) · None",
				"        --addon <value>                Include an optional addon. Repeat for each addon.",
				"                                       Cloudflare API · commitlint · Docker API · Expo EAS · Fly.io API · GitHub CI · GitHub Deploy · GitHub Updates · Lefthook · Local Services · Production Check · Railway API · Redis Cache · Shared Package · Vercel Web · Vitest · VS Code · Worker",
				"        --email <value>                Resend · Postmark · SMTP · None",
				"        --no-install                   Do not install dependencies.",
				"        --no-git                       Do not initialize a Git repository.",
				"        --yes                          Never ask. Take the default for every value you don't pass.",
				"        --json                         Print one version 1 result envelope and never ask; fields are added only.",
				"",
				"  forge init options",
				"    -c, --config <value>               Read the required module mapping from a JSON file.",
				"        --dry-run                      Preview the Forge state files without writing them.",
				"        --json                         Print one version 1 result envelope and never ask; fields are added only.",
				"",
				"  forge list options",
				"        --kind <value>                 Filter the catalog by addon, framework, or template.",
				"        --json                         Print stable version 1 JSON; fields are added only.",
				"",
				"  forge info options",
				"        --json                         Print stable version 1 JSON; fields are added only.",
				"",
				"  forge inspect options",
				"        --json                         Print stable version 1 JSON. Fields are added only.",
				"",
				"  forge detach options",
				"        --dry-run                      Preview the ownership change without writing files.",
				"        --json                         Print one version 1 result envelope and never ask; fields are added only.",
				"",
				"  forge doctor options",
				"        --env-file <value>             Read a project env file. Process values take precedence.",
				"        --json                         Print version 1 JSON findings.",
				"",
				"  forge add options",
				"        --name <value>                 Name the web app that forge add <framework> creates.",
				"        --no-install                   Skip the install and reformat when the addon replaces your linter.",
				"        --from <value>                 Import a local descriptor or npm:@scope/name@1.0.0.",
				"        --sha256 <value>               Confirm the SHA-256 of the descriptor passed to --from.",
				"        --replace                      Replace a previously imported addon with the confirmed descriptor.",
				"        --client                       Mark the web app that forge add <framework> creates as an API client.",
				"        --keep-user                    Keep your values when resolving conflicts.",
				"        --accept-forge                 Take Forge's values when resolving conflicts.",
				"        --dry-run                      Print the files this would write, remove, and move, and change nothing.",
				"        --yes                          Never ask for a web app name. Stop when --name is missing.",
				"        --json                         Print one version 1 result envelope and never ask; fields are added only.",
				"",
				"  forge remove options",
				"        --keep-user                    Keep your values when resolving conflicts.",
				"        --accept-forge                 Take Forge's values when resolving conflicts.",
				"        --dry-run                      Print the files this would write, remove, and move, and change nothing.",
				"        --yes                          Never ask which one you mean. Take the web app over an addon of the same name, and stop when several web apps match.",
				"        --json                         Print one version 1 result envelope and never ask; fields are added only.",
				"",
				"  forge update options",
				"        --keep-user                    Keep your values when resolving conflicts.",
				"        --accept-forge                 Take Forge's values when resolving conflicts.",
				"        --dry-run                      Print the files this would write, remove, and move, and change nothing.",
				"        --only <value>                 Update an installed addon by ID across all its targets. Repeat --only to select more addons.",
				"        --diff                         Preview safe text changes as a unified patch without writing files.",
				"        --check                        Exit 2 when an update would change your files, and change nothing.",
				"        --json                         Print one version 1 result envelope and never ask; fields are added only.",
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
		for (const key of Object.keys(options))
			expect(output).toContain(`--${key}`);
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

	it("states --name and --yes under each command that takes them", () => {
		const lines = captureHelp();
		const meaningUnder = (section: string, flag: string) => {
			const start = lines.findIndex(
				(line) => line.trim() === `│    ${section}`,
			);

			const end = lines.findIndex(
				(line, index) => index > start && line.trim() === "│",
			);

			return lines
				.slice(start, end)
				.find((line) => line.includes(`--${flag} `))
				?.replace(/^│\s+--\S+(?: <value>)?\s+/, "");
		};

		expect(meaningUnder("forge [create] options", "name")).toBe(
			"A name for the project.",
		);

		expect(meaningUnder("forge add options", "name")).toBe(
			"Name the web app that forge add <framework> creates.",
		);

		expect(meaningUnder("forge add options", "yes")).toContain("--name");
		expect(meaningUnder("forge remove options", "yes")).toContain(
			"several web apps",
		);

		expect(meaningUnder("forge update options", "yes")).toBeUndefined();
	});

	it("derives choice hints with availability markers", () => {
		const output = captureHelp().join("\n");

		expect(output).toContain("Node.js · Bun (soon) · Deno (soon)");
		expect(output).toContain("Same app · Convex (soon) · Hono");
		expect(output).toContain("PlanetScale · Neon · Nile · Supabase");
	});

	it("lists the registry's commands in the README and requires explicit adoption", () => {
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

		for (const text of [readme, captureHelp().join("\n")]) {
			expect(text).toContain("forge init");
			expect(text).not.toContain("--reconcile");
		}
	});
});
