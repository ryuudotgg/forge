import { beforeEach, describe, expect, it, vi } from "vitest";
import addonsStep from "../src/steps/addons/select";
import { SKIP } from "../src/steps/types";

const promptMocks = vi.hoisted(() => ({
	multiselect: vi.fn(),
}));

const catalogMocks = vi.hoisted(() => ({
	getCatalogEntry: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
	isCancel: () => false,
	multiselect: promptMocks.multiselect,
}));

vi.mock("@ryuugg/generators", async (importOriginal) => {
	const original = await importOriginal<typeof import("@ryuugg/generators")>();
	return {
		...original,
		getCatalogEntry: catalogMocks.getCatalogEntry,
	};
});

const generators =
	await vi.importActual<typeof import("@ryuugg/generators")>(
		"@ryuugg/generators",
	);

beforeEach(() => {
	promptMocks.multiselect.mockReset();
	catalogMocks.getCatalogEntry.mockReset();
	catalogMocks.getCatalogEntry.mockImplementation(generators.getCatalogEntry);
});

describe("addons step", () => {
	it("preselects the recommended addons and returns the interactive choice", async () => {
		promptMocks.multiselect.mockResolvedValue(["github-updates"]);

		await expect(
			addonsStep.execute({ web: "nextjs", backend: "self" }),
		).resolves.toEqual(["github-updates"]);

		expect(promptMocks.multiselect).toHaveBeenCalledWith({
			initialValues: ["commitlint", "github-ci", "lefthook", "vscode"],
			message: "Which addons do you want to include?",
			options: [
				{
					hint: "Enforce conventional commits.",
					label: "commitlint",
					value: "commitlint",
				},
				{
					hint: "Add GitHub Actions CI.",
					label: "GitHub CI",
					value: "github-ci",
				},
				{
					hint: "Open weekly Forge update pull requests.",
					label: "GitHub Updates",
					value: "github-updates",
				},
				{
					hint: "Add lefthook git hooks.",
					label: "Lefthook",
					value: "lefthook",
				},
				{
					hint: "Check required production settings offline.",
					label: "Production Check",
					value: "production-check",
				},
				{
					hint: "Create a shared utilities package.",
					label: "Shared Package",
					value: "shared",
				},
				{
					hint: "Test the generated web app with Vitest.",
					label: "Vitest",
					value: "vitest",
				},
				{
					hint: "Configure VS Code workspace.",
					label: "VS Code",
					value: "vscode",
				},
				{
					hint: "Add a background worker service.",
					label: "Worker",
					value: "worker",
				},
			],
			required: false,
		});
	});

	it("hides hidden catalog entries from the options and preselection", async () => {
		catalogMocks.getCatalogEntry.mockImplementation((id: string) => {
			const entry = generators.getCatalogEntry(id);
			if (entry === undefined || id !== "lefthook") return entry;
			return { ...entry, hidden: true };
		});

		promptMocks.multiselect.mockResolvedValue([]);

		await expect(addonsStep.execute({})).resolves.toBe(SKIP);

		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({
				initialValues: ["commitlint", "github-ci", "vscode"],
				options: [
					expect.objectContaining({ value: "commitlint" }),
					expect.objectContaining({ value: "github-ci" }),
					expect.objectContaining({ value: "github-updates" }),
					expect.objectContaining({ value: "shared" }),
					expect.objectContaining({ value: "vitest" }),
					expect.objectContaining({ value: "vscode" }),
					expect.objectContaining({ value: "worker" }),
				],
			}),
		);
	});

	it("skips without prompting when no catalog entry is available", async () => {
		catalogMocks.getCatalogEntry.mockReturnValue(undefined);
		await expect(addonsStep.execute({})).resolves.toBe(SKIP);
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});
});
