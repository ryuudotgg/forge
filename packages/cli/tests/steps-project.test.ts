import {
	chmod,
	mkdir,
	mkdtemp,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFields } from "@ryuugg/generators";
import { Effect, Result, Schema } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { orchestrate } from "../src/orchestrator";
import { endRun, runContext, startRun } from "../src/run";
import catalogsStep from "../src/steps/project/catalogs";
import linterStep from "../src/steps/project/linter";
import nameStep from "../src/steps/project/name";
import packageManagerStep from "../src/steps/project/package-manager";
import pathStep, { occupiedTargetIssue } from "../src/steps/project/path";
import runtimeStep from "../src/steps/project/runtime";
import { SKIP } from "../src/steps/types";

const promptMocks = vi.hoisted(() => ({
	logError: vi.fn(),
	logWarn: vi.fn(),
	select: vi.fn(),
	text: vi.fn(),
}));

const coreMocks = vi.hoisted(() => ({
	checkPackageManager: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
	cancel: vi.fn(),
	isCancel: () => false,
	log: { error: promptMocks.logError, warn: promptMocks.logWarn },
	select: promptMocks.select,
	text: promptMocks.text,
}));

vi.mock("@ryuugg/core", async (importOriginal) => {
	const original = await importOriginal<typeof import("@ryuugg/core")>();
	return {
		...original,
		checkPackageManager: coreMocks.checkPackageManager,
	};
});

async function withoutAsking<T>(run: () => Promise<T>): Promise<T> {
	startRun(runContext("apply", "default"));
	try {
		return await run();
	} finally {
		endRun();
	}
}

interface TextPromptOptions {
	defaultValue?: string;
	validate?: (value: string) => string | undefined;
}

describe("project steps", () => {
	beforeEach(() => {
		coreMocks.checkPackageManager.mockReset();
		coreMocks.checkPackageManager.mockReturnValue(
			Effect.succeed({ ok: true, message: "ok" }),
		);

		promptMocks.logError.mockReset();
		promptMocks.logWarn.mockReset();
		promptMocks.select.mockReset();
		promptMocks.text.mockReset();
	});

	describe("package manager", () => {
		it("defaults to Bun when the runtime is Bun", async () => {
			await expect(
				withoutAsking(() => packageManagerStep.execute({ runtime: "Bun" })),
			).resolves.toBe("Bun");
		});

		it("defaults to pnpm for every other runtime", async () => {
			await expect(
				withoutAsking(() => packageManagerStep.execute({ runtime: "Deno" })),
			).resolves.toBe("pnpm");

			await expect(
				withoutAsking(() => packageManagerStep.execute({})),
			).resolves.toBe("pnpm");
		});

		it("validates a supplied package manager against the version gate", async () => {
			await expect(
				Promise.resolve(packageManagerStep.validate?.("npm", {})),
			).resolves.toBeUndefined();

			expect(coreMocks.checkPackageManager).toHaveBeenCalledWith("npm");
		});

		it("exits from validate when the supplied package manager fails the version gate", async () => {
			const exit = vi.spyOn(process, "exit").mockImplementation(((
				code?: string | number | null,
			) => {
				throw new Error(`exit:${code ?? 0}`);
			}) as never);

			try {
				coreMocks.checkPackageManager.mockReturnValue(
					Effect.succeed({
						ok: false,
						message:
							"You need Yarn v4 or later to forge a project, but you're running v1.22.22.",
					}),
				);

				await expect(
					Promise.resolve(packageManagerStep.validate?.("Yarn", {})),
				).rejects.toThrow("exit:1");

				expect(promptMocks.logError).toHaveBeenCalledWith(
					"You need Yarn v4 or later to forge a project, but you're running v1.22.22.",
				);
			} finally {
				exit.mockRestore();
			}
		});

		it("leaves invalid supplied values to the schema decoder", async () => {
			await expect(
				Promise.resolve(packageManagerStep.validate?.("yarn-classic", {})),
			).resolves.toBeUndefined();

			expect(coreMocks.checkPackageManager).not.toHaveBeenCalled();
			expect(promptMocks.logError).not.toHaveBeenCalled();
		});

		it("marks the smart default as recommended and returns the selection", async () => {
			promptMocks.select.mockResolvedValue("Bun");
			coreMocks.checkPackageManager.mockReturnValue(
				Effect.succeed({
					message: "Bun v1.2.19",
					ok: true,
				}),
			);

			await expect(
				packageManagerStep.execute({ runtime: "Node.js" }),
			).resolves.toBe("Bun");

			expect(promptMocks.select).toHaveBeenCalledWith(
				expect.objectContaining({
					options: [
						{ label: "pnpm (Recommended)", value: "pnpm" },
						{ label: "npm", value: "npm" },
						{ label: "Yarn", value: "Yarn" },
						{ label: "Bun", value: "Bun" },
					],
				}),
			);

			expect(coreMocks.checkPackageManager).toHaveBeenCalledWith("Bun");
		});

		it("exits when the selected package manager is unusable", async () => {
			const exit = vi.spyOn(process, "exit").mockImplementation(((
				code?: string | number | null,
			) => {
				throw new Error(`exit:${code ?? 0}`);
			}) as never);

			try {
				promptMocks.select.mockResolvedValue("pnpm");
				coreMocks.checkPackageManager.mockReturnValue(
					Effect.succeed({
						message:
							"You don't have pnpm installed, please install it and try again.",
						ok: false,
					}),
				);

				await expect(packageManagerStep.execute({})).rejects.toThrow("exit:1");

				expect(promptMocks.logError).toHaveBeenCalledWith(
					"You don't have pnpm installed, please install it and try again.",
				);
			} finally {
				exit.mockRestore();
			}
		});
	});

	describe("name", () => {
		it("uses the configured name and slug without prompting", async () => {
			await expect(
				nameStep.execute({ name: "Acme", slug: "acme" }),
			).resolves.toEqual({ name: "Acme", slug: "acme" });

			expect(promptMocks.text).not.toHaveBeenCalled();
		});

		it("derives the slug from the configured name", async () => {
			await expect(nameStep.execute({ name: "My App" })).resolves.toEqual({
				name: "My App",
				slug: "my-app",
			});
		});

		it("validates names and derived slugs in the prompt", async () => {
			let validate: TextPromptOptions["validate"];
			promptMocks.text.mockImplementation((options: TextPromptOptions) => {
				validate = options.validate;
				return Promise.resolve("Acme");
			});

			await expect(nameStep.execute({})).resolves.toEqual({
				name: "Acme",
				slug: "acme",
			});

			expect(validate?.("")).toBe("Give your project a name.");
			expect(validate?.("a".repeat(215))).toBe(
				"Your project name can be at most 214 characters long.",
			);

			expect(validate?.("!!!")).toBe(
				'We couldn\'t make a package name from "!!!". Try a name with letters or numbers.',
			);

			expect(validate?.("Acme")).toBeUndefined();
		});

		it("trims prompted names before deriving the slug", async () => {
			promptMocks.text.mockResolvedValue("  Acme  ");

			await expect(nameStep.execute({})).resolves.toEqual({
				name: "Acme",
				slug: "acme",
			});
		});
	});

	describe("path", () => {
		it("rejects paths that escape the current directory", () => {
			for (const value of ["./../escape", "./.."]) {
				const result = Schema.decodeResult(createFields.path.schema)(value);
				expect(Result.isFailure(result)).toBe(true);
			}
		});

		it("accepts nested paths and the current directory", () => {
			for (const value of ["./apps/web", "./my-app", "."]) {
				const result = Schema.decodeResult(createFields.path.schema)(value);
				expect(Result.isSuccess(result)).toBe(true);
			}
		});

		it("defaults to the slug directory when no path is configured", async () => {
			await expect(
				withoutAsking(() => pathStep.execute({ slug: "acme" })),
			).resolves.toBe("./acme");
		});

		it("accepts a missing or empty target directory", async () => {
			const root = await mkdtemp(join(tmpdir(), "forge-path-"));
			try {
				expect(occupiedTargetIssue(join(root, "missing"))).toBeUndefined();
				expect(occupiedTargetIssue(root)).toBeUndefined();
			} finally {
				await rm(root, { force: true, recursive: true });
			}
		});

		it("names what occupies a target directory", async () => {
			const root = await mkdtemp(join(tmpdir(), "forge-path-"));
			try {
				await writeFile(join(root, "package.json"), "{}");
				expect(occupiedTargetIssue(root)).toBe(
					`"${root}" already holds package.json. Pick a new or empty directory.`,
				);

				for (const name of ["a.ts", "b.ts", "c.ts"])
					await writeFile(join(root, name), "");

				expect(occupiedTargetIssue(root)).toContain(
					"already holds a.ts, b.ts, c.ts, and 1 more.",
				);

				await mkdir(join(root, ".forge"));
				await writeFile(join(root, ".forge", "manifest.json"), "{}");
				expect(occupiedTargetIssue(root)).toBe(
					`"${root}" already holds a Forge project. Run forge add or forge update inside it instead.`,
				);

				expect(occupiedTargetIssue(join(root, "package.json"))).toBe(
					`"${join(root, "package.json")}" is a file, so we can't create your project there. Pick another path.`,
				);
			} finally {
				await rm(root, { force: true, recursive: true });
			}
		});

		it("refuses a dangling symlink target", async () => {
			const root = await mkdtemp(join(tmpdir(), "forge-path-"));
			try {
				const link = join(root, "acme");
				await symlink(join(root, "gone"), link);
				expect(occupiedTargetIssue(link)).toBe(
					`"${link}" can't be read, so we can't create your project there. Pick another path.`,
				);
			} finally {
				await rm(root, { force: true, recursive: true });
			}
		});

		it.skipIf(process.getuid?.() === 0)(
			"refuses a target directory it cannot read",
			async () => {
				const root = await mkdtemp(join(tmpdir(), "forge-path-"));
				try {
					await chmod(root, 0o000);
					expect(occupiedTargetIssue(root)).toBe(
						`"${root}" can't be read, so we can't create your project there. Pick another path.`,
					);

					const hidden = join(root, "acme");
					expect(occupiedTargetIssue(hidden)).toBe(
						`"${hidden}" can't be read, so we can't create your project there. Pick another path.`,
					);
				} finally {
					await chmod(root, 0o700);
					await rm(root, { force: true, recursive: true });
				}
			},
		);

		it("exits when the default slug directory is occupied", async () => {
			const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
				throw new Error(`exit:${code ?? 0}`);
			});

			try {
				await expect(
					withoutAsking(() =>
						orchestrate([pathStep], {
							values: { slug: "src" },
							nones: new Set(),
						}),
					),
				).rejects.toThrow("exit:1");

				expect(promptMocks.logError).toHaveBeenCalledWith(
					expect.stringMatching(/^"\.\/src" already holds /),
				);
			} finally {
				exit.mockRestore();
			}
		});

		it("exits when a supplied target is occupied", () => {
			const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
				throw new Error(`exit:${code ?? 0}`);
			});

			try {
				expect(() => pathStep.validate?.(".", {})).toThrow("exit:1");
				expect(promptMocks.logError).toHaveBeenCalledWith(
					expect.stringMatching(/^The current directory already holds /),
				);
			} finally {
				exit.mockRestore();
			}
		});

		it("prompts with the slug default and validates relative paths", async () => {
			let captured: TextPromptOptions | undefined;
			promptMocks.text.mockImplementation((options: TextPromptOptions) => {
				captured = options;
				return Promise.resolve("./somewhere");
			});

			await expect(pathStep.execute({ slug: "acme" })).resolves.toBe(
				"./somewhere",
			);

			expect(captured?.defaultValue).toBe("./acme");
			expect(captured?.validate?.("")).toBeUndefined();
			expect(captured?.validate?.("/abs")).toBe(
				'"/abs" is an absolute path, so pick one inside the working directory, like my-app.',
			);

			expect(captured?.validate?.(".")).toMatch(
				/^The current directory already holds .+\. Pick a new or empty directory\.$/,
			);
		});
	});

	describe("runtime", () => {
		it("marks Node.js as recommended and Bun and Deno as coming soon", async () => {
			promptMocks.select.mockResolvedValue("Node.js");

			await expect(runtimeStep.execute({})).resolves.toBe("Node.js");

			expect(promptMocks.select).toHaveBeenCalledWith(
				expect.objectContaining({
					options: [
						{ label: "Node.js (Recommended)", value: "Node.js" },
						{ label: "Bun", value: "Bun", hint: "coming soon" },
						{ label: "Deno", value: "Deno", hint: "coming soon" },
					],
				}),
			);
		});

		it("warns and asks again when an announced runtime is picked", async () => {
			promptMocks.select
				.mockResolvedValueOnce("Deno")
				.mockResolvedValueOnce("Node.js");

			await expect(runtimeStep.execute({})).resolves.toBe("Node.js");

			expect(promptMocks.logWarn).toHaveBeenCalledWith(
				"We don't support Deno yet.",
			);

			expect(promptMocks.select).toHaveBeenCalledTimes(2);
		});
	});

	describe("linter", () => {
		it("returns the selected linter", async () => {
			promptMocks.select.mockResolvedValue("biome");

			await expect(linterStep.execute({})).resolves.toBe("biome");

			expect(promptMocks.select).toHaveBeenCalledWith(
				expect.objectContaining({
					options: [
						{ label: "Biome", value: "biome" },
						{ label: "Oxc", value: "oxc" },
						{
							label: "ESLint + Prettier",
							value: "eslint-prettier",
							hint: "coming soon",
						},
						{ label: "None", value: "none" },
					],
				}),
			);
		});

		it("warns and re-prompts when an unavailable linter is selected", async () => {
			promptMocks.select
				.mockResolvedValueOnce("eslint-prettier")
				.mockResolvedValueOnce("biome");

			await expect(linterStep.execute({})).resolves.toBe("biome");

			expect(promptMocks.logWarn).toHaveBeenCalledWith(
				"We don't support ESLint + Prettier yet.",
			);

			expect(promptMocks.select).toHaveBeenCalledTimes(2);
		});

		it("skips when None is selected", async () => {
			promptMocks.select.mockResolvedValue("none");
			await expect(linterStep.execute({})).resolves.toBe(SKIP);
		});
	});

	describe("catalogs", () => {
		it("only runs for pnpm projects", () => {
			expect(catalogsStep.shouldRun({ packageManager: "pnpm" })).toBe(true);
			expect(catalogsStep.shouldRun({ packageManager: "npm" })).toBe(false);
			expect(catalogsStep.shouldRun({})).toBe(false);
		});

		it("returns the selected catalog mode with hints", async () => {
			promptMocks.select.mockResolvedValue("scoped");

			await expect(catalogsStep.execute({})).resolves.toBe("scoped");

			expect(promptMocks.select).toHaveBeenCalledWith(
				expect.objectContaining({
					options: [
						{
							hint: "single shared catalog for all deps",
							label: "Flat",
							value: "flat",
						},
						{
							hint: "one catalog per group (catalog:framework, catalog:tooling, ...)",
							label: "Scoped",
							value: "scoped",
						},
						{
							hint: "no catalogs, inline version strings",
							label: "None",
							value: "none",
						},
					],
				}),
			);
		});

		it("keeps None as its own catalog mode", async () => {
			promptMocks.select.mockResolvedValue("none");
			await expect(catalogsStep.execute({})).resolves.toBe("none");
		});
	});
});
