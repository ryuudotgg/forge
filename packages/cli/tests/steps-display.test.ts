import * as generators from "@ryuugg/generators";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { version } from "../package.json" with { type: "json" };
import { endRun, runContext, startRun } from "../src/run";
import introStep from "../src/steps/intro";
import outroStep from "../src/steps/outro";
import summaryStep from "../src/steps/summary";
import { type PartialConfig, SKIP } from "../src/steps/types";
import { listAnd } from "../src/utils/list";
import { webAppLabels } from "../src/utils/web-apps";

const promptMocks = vi.hoisted(() => ({
	intro: vi.fn<(message: string) => void>(),
	logSuccess: vi.fn<(message: string) => void>(),
	note: vi.fn<(message?: string, title?: string) => void>(),
	outro: vi.fn<(message?: string) => void>(),
}));

vi.mock("@clack/prompts", () => ({
	intro: promptMocks.intro,
	log: { success: promptMocks.logSuccess },
	note: promptMocks.note,
	outro: promptMocks.outro,
}));

const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
function stripAnsi(text: string): string {
	return text.replace(ansiPattern, "");
}

async function withoutAsking<T>(run: () => Promise<T>): Promise<T> {
	startRun(runContext("apply", "default"));

	try {
		return await run();
	} finally {
		endRun();
	}
}

beforeEach(() => {
	promptMocks.intro.mockReset();
	promptMocks.logSuccess.mockReset();
	promptMocks.note.mockReset();
	promptMocks.outro.mockReset();
});

describe("summary step", () => {
	it("labels a custom primary name even without secondary apps", () => {
		expect(webAppLabels({ web: "nextjs" })).toEqual(["Next.js"]);
		expect(webAppLabels({ web: "nextjs", webName: "vault" })).toEqual([
			"vault (Next.js)",
		]);

		expect(
			webAppLabels({
				web: "nextjs",
				webName: "vault",
				webApps: [{ name: "web", framework: "tanstack-router" }],
			}),
		).toEqual(["vault (Next.js)", "web (TanStack Router)"]);
	});

	it("names the primary and every secondary framework", async () => {
		await summaryStep.execute({
			path: "./preview",
			slug: "acme",
			web: "tanstack-router",
			webApps: [
				{ name: "admin", framework: "nextjs", client: true },
				{ name: "docs", framework: "react-router" },
			],
		});

		const [body] = promptMocks.note.mock.calls[0] ?? [];
		expect(body).toContain("Framework: TanStack Router");
		expect(body).toContain(
			"Web apps: web (TanStack Router), admin (Next.js), and docs (React Router)",
		);

		expect(body).toContain("apps/admin");
		expect(body).toContain("apps/docs");
	});

	it("skips without a note when the run does not ask", async () => {
		await expect(withoutAsking(() => summaryStep.execute({}))).resolves.toBe(
			SKIP,
		);

		expect(promptMocks.note).not.toHaveBeenCalled();
	});

	it("notes the resolved framework, template, and module roots", async () => {
		await expect(
			summaryStep.execute({ path: "./preview", slug: "acme", web: "nextjs" }),
		).resolves.toBe(SKIP);

		expect(promptMocks.note).toHaveBeenCalledTimes(1);

		const [body, title] = promptMocks.note.mock.calls[0] ?? [];

		expect(title).toBe("Forge Plan");
		expect(body).toContain("Framework: Next.js");
		expect(body).toContain("Template: Base");
		expect(body).toContain("Addons: pnpm Workspace, TypeScript, .gitignore\n");

		expect(body).toContain("Modules:");
		expect(body).toContain("apps/web");
	});

	it.each([
		["nextjs", "Next.js"],
		["tanstack-router", "TanStack Router"],
	] as const)(
		"keeps %s as the framework when Hono hosts the backend",
		async (web, framework) => {
			await expect(
				summaryStep.execute({
					backend: "hono",
					addons: web === "tanstack-router" ? ["docker-api"] : [],
					path: "./preview",
					slug: "acme",
					web,
				}),
			).resolves.toBe(SKIP);

			const [body, title] = promptMocks.note.mock.calls[0] ?? [];

			expect(title).toBe("Forge Plan");
			expect(body).toContain(`Framework: ${framework}`);
			expect(body).toContain("Backend: Hono");
			expect(body).toContain("apps/server");
			expect(body).toContain("Template: Base");
		},
	);

	it("falls back to none for an empty config", async () => {
		await expect(summaryStep.execute({})).resolves.toBe(SKIP);

		expect(promptMocks.note).toHaveBeenCalledTimes(1);

		const [body, title] = promptMocks.note.mock.calls[0] ?? [];

		expect(title).toBe("Forge Plan");
		expect(body).toContain("Framework: None");
		expect(body).toContain("Template: None");
		expect(body).toContain("Addons: pnpm Workspace, TypeScript, .gitignore");
		expect(body).not.toContain("Modules:");
	});

	it("keeps the summary usable and exits successfully when planning defects", async () => {
		const defect = new Error("synthetic summary defect");
		const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
		const exit = vi.spyOn(process, "exit");
		const loaded = generators.loadDefinitionRegistry();
		let templateChecks = 0;
		const loadRegistry = vi
			.spyOn(generators, "loadDefinitionRegistry")
			.mockReturnValue({
				...loaded,
				registry: {
					...loaded.registry,
					templates: loaded.registry.templates.map((template) =>
						template.id === "nextjs/base"
							? {
									...template,
									when: (config) => {
										templateChecks += 1;
										if (templateChecks === 1) return template.when(config);
										throw defect;
									},
								}
							: template,
					),
				},
			});

		try {
			await expect(summaryStep.execute({ web: "nextjs" })).resolves.toBe(SKIP);

			const [body, title] = promptMocks.note.mock.calls[0] ?? [];
			expect(title).toBe("Forge Plan");
			expect(body).toContain("Framework: Next.js");
			expect(body).not.toContain("Modules:");
			expect(stderr).toHaveBeenCalledTimes(1);
			expect(String(stderr.mock.calls[0]?.[0])).toContain(
				"synthetic summary defect",
			);

			expect(exit).not.toHaveBeenCalled();
		} finally {
			loadRegistry.mockRestore();
			exit.mockRestore();
			stderr.mockRestore();
		}
	});
});

describe("intro step", () => {
	it("prints the banner and starts the forge when interactive", async () => {
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await introStep.execute({});

			const logged = logSpy.mock.calls
				.map((call) => call.map(String).join(" "))
				.join("\n");

			expect(stripAnsi(logged)).toContain(`v${version}`);
		} finally {
			logSpy.mockRestore();
		}

		expect(promptMocks.intro).toHaveBeenCalledTimes(1);

		const [message] = promptMocks.intro.mock.calls[0] ?? [];

		expect(stripAnsi(message ?? "")).toBe(" START THE FORGE ");
	});

	it("skips without a banner when the run does not ask", async () => {
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await expect(withoutAsking(() => introStep.execute({}))).resolves.toBe(
				SKIP,
			);

			expect(logSpy).not.toHaveBeenCalled();
		} finally {
			logSpy.mockRestore();
		}

		expect(promptMocks.intro).not.toHaveBeenCalled();
	});
});

describe("outro step", () => {
	const reference: PartialConfig = {
		name: "acme",
		orm: "drizzle",
		packageManager: "pnpm",
		path: "./acme",
		slug: "acme",
	};

	const quoted = (dependenciesInstalled: boolean) =>
		generators
			.firstCommands(generators.resolveForgeConfig(reference), {
				dependenciesInstalled,
			})
			.map(({ command }) => `"${command}"`);

	it("quotes the README's first commands, install included, when dependencies were not installed", async () => {
		await expect(
			withoutAsking(() => outroStep.execute(reference)),
		).resolves.toBe(SKIP);

		expect(quoted(false)).toEqual([
			'"pnpm install"',
			'"pnpm --filter @acme/db run push"',
			'"pnpm dev"',
		]);

		expect(promptMocks.outro).not.toHaveBeenCalled();
		expect(promptMocks.logSuccess).toHaveBeenCalledWith(
			`We created acme in ./acme. Run "cd ./acme", then ${listAnd.format(quoted(false))}, in that order. README.md explains each one.`,
		);
	});

	it("leaves the install out once create installed the dependencies", async () => {
		await withoutAsking(() =>
			outroStep.execute({ ...reference, dependenciesInstalled: true }),
		);

		expect(quoted(true)).toEqual([
			'"pnpm --filter @acme/db run push"',
			'"pnpm dev"',
		]);

		expect(promptMocks.logSuccess).toHaveBeenCalledWith(
			`We created acme in ./acme. Run "cd ./acme", then ${listAnd.format(quoted(true))}, in that order. README.md explains each one.`,
		);
	});

	it("prints the same commands before celebrating in the wizard", async () => {
		await outroStep.execute({ ...reference, dependenciesInstalled: true });

		expect(promptMocks.logSuccess).toHaveBeenCalledWith(
			`Run "cd ./acme", then ${listAnd.format(quoted(true))}, in that order. README.md explains each one.`,
		);

		expect(promptMocks.outro).toHaveBeenCalledTimes(1);

		const [message] = promptMocks.outro.mock.calls[0] ?? [];

		expect(stripAnsi(message ?? "")).toBe(
			"You've forged a MYTHIC grade project!",
		);
	});

	it("quotes a project path with spaces and the chosen package manager", async () => {
		await withoutAsking(() =>
			outroStep.execute({
				name: "tiny",
				packageManager: "Bun",
				path: "./my tiny",
				slug: "tiny",
			}),
		);

		expect(promptMocks.logSuccess).toHaveBeenCalledWith(
			`We created tiny in ./my tiny. Run "cd "./my tiny"", then "bun install" and "bun run dev", in that order. README.md explains each one.`,
		);
	});
});
