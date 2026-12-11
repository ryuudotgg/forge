import { beforeEach, describe, expect, it, vi } from "vitest";
import nativeStyleFrameworkStep from "../src/steps/style/native-framework";
import uiLibraryStep from "../src/steps/style/ui-library";
import styleFrameworkStep from "../src/steps/style/web-framework";
import { SKIP } from "../src/steps/types";

const promptMocks = vi.hoisted(() => ({
	cancel: vi.fn(),
	isCancel: vi.fn(),
	logWarn: vi.fn(),
	select: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
	cancel: promptMocks.cancel,
	isCancel: promptMocks.isCancel,
	log: { warn: promptMocks.logWarn },
	select: promptMocks.select,
}));

beforeEach(() => {
	promptMocks.cancel.mockReset();
	promptMocks.isCancel.mockReset();
	promptMocks.isCancel.mockReturnValue(false);
	promptMocks.logWarn.mockReset();
	promptMocks.select.mockReset();
});

describe("style framework step", () => {
	it("names all web apps in the styling prompt", async () => {
		promptMocks.select.mockResolvedValue("tailwind");

		await styleFrameworkStep.execute({
			web: "tanstack-router",
			webApps: [
				{ name: "admin", framework: "nextjs" },
				{ name: "docs", framework: "react-router" },
			],
		});

		expect(promptMocks.select).toHaveBeenCalledWith(
			expect.objectContaining({
				message:
					"Which styling framework do you want to use for web (TanStack Router), admin (Next.js), and docs (React Router)?",
			}),
		);
	});

	it("only runs when a web or desktop framework is selected", () => {
		expect(styleFrameworkStep.shouldRun({})).toBe(false);
		expect(styleFrameworkStep.shouldRun({ web: "nextjs" })).toBe(true);
		expect(styleFrameworkStep.shouldRun({ desktop: "tauri" })).toBe(true);
	});

	it("joins the selected framework labels in the interactive message", async () => {
		promptMocks.select.mockResolvedValue("tailwind");

		await expect(
			styleFrameworkStep.execute({ desktop: "electron", web: "nextjs" }),
		).resolves.toBe("tailwind");

		expect(promptMocks.select).toHaveBeenCalledWith({
			message:
				"Which styling framework do you want to use for Next.js and Electron?",
			options: [
				{ label: "Tailwind CSS", value: "tailwind" },
				{ label: "UnoCSS", value: "unocss", hint: "coming soon" },
				{ label: "None", value: "none" },
			],
		});
	});

	it("drops absent frameworks from the interactive message", async () => {
		promptMocks.select.mockResolvedValue("tailwind");

		await expect(styleFrameworkStep.execute({ web: "nextjs" })).resolves.toBe(
			"tailwind",
		);

		expect(promptMocks.select).toHaveBeenCalledWith(
			expect.objectContaining({
				message: "Which styling framework do you want to use for Next.js?",
			}),
		);
	});

	it("warns and re-prompts when an unavailable style framework is selected", async () => {
		promptMocks.select
			.mockResolvedValueOnce("unocss")
			.mockResolvedValueOnce("tailwind");

		await expect(styleFrameworkStep.execute({ web: "nextjs" })).resolves.toBe(
			"tailwind",
		);

		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"We don't support UnoCSS yet.",
		);

		expect(promptMocks.select).toHaveBeenCalledTimes(2);
	});

	it("skips when none is selected interactively", async () => {
		promptMocks.select.mockResolvedValue("none");

		await expect(styleFrameworkStep.execute({ web: "nextjs" })).resolves.toBe(
			SKIP,
		);
	});
});

describe("native style framework step", () => {
	it("only runs when a mobile framework is selected", () => {
		expect(nativeStyleFrameworkStep.shouldRun({})).toBe(false);
		expect(nativeStyleFrameworkStep.shouldRun({ mobile: "expo" })).toBe(true);
	});

	it("names the mobile framework and marks unavailable choices", async () => {
		promptMocks.select.mockResolvedValue("none");

		await expect(
			nativeStyleFrameworkStep.execute({ mobile: "expo" }),
		).resolves.toBe(SKIP);

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Which styling framework do you want to use for Expo?",
			options: [
				{ label: "NativeWind", value: "nativewind" },
				{ label: "Tamagui", value: "tamagui", hint: "coming soon" },
				{ label: "Unistyles", value: "unistyles", hint: "coming soon" },
				{ label: "None", value: "none" },
			],
		});
	});

	it("warns and re-prompts when an unavailable native style is selected", async () => {
		promptMocks.select
			.mockResolvedValueOnce("tamagui")
			.mockResolvedValueOnce("none");

		await expect(
			nativeStyleFrameworkStep.execute({ mobile: "expo" }),
		).resolves.toBe(SKIP);

		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"We don't support Tamagui yet.",
		);

		expect(promptMocks.select).toHaveBeenCalledTimes(2);
	});

	it("skips when none is selected interactively", async () => {
		promptMocks.select.mockResolvedValue("none");

		await expect(
			nativeStyleFrameworkStep.execute({ mobile: "expo" }),
		).resolves.toBe(SKIP);
	});

	it("returns the NativeWind selection", async () => {
		promptMocks.select.mockResolvedValue("nativewind");

		await expect(
			nativeStyleFrameworkStep.execute({ mobile: "expo" }),
		).resolves.toBe("nativewind");

		expect(promptMocks.logWarn).not.toHaveBeenCalled();
	});
});

describe("ui library step", () => {
	it("names all web apps in the primitive library prompt", async () => {
		promptMocks.select.mockResolvedValue("radix");

		await uiLibraryStep.execute({
			web: "nextjs",
			webApps: [{ name: "admin", framework: "react-router" }],
		});

		expect(promptMocks.select).toHaveBeenCalledWith(
			expect.objectContaining({
				message:
					"Which primitive library should your UI components use for web (Next.js) and admin (React Router)?",
			}),
		);
	});

	it("only runs when a web framework has a style", () => {
		expect(uiLibraryStep.shouldRun({})).toBe(false);
		expect(uiLibraryStep.shouldRun({ web: "nextjs" })).toBe(false);
		expect(uiLibraryStep.shouldRun({ web: "nextjs", style: "tailwind" })).toBe(
			true,
		);
	});

	it("returns the interactive choice", async () => {
		promptMocks.select.mockResolvedValue("radix");

		await expect(uiLibraryStep.execute({ web: "nextjs" })).resolves.toBe(
			"radix",
		);

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Which primitive library should your UI components use?",
			options: [
				{ label: "Base UI", value: "base-ui" },
				{ label: "Radix UI", value: "radix" },
			],
		});
	});

	it("exits through cancel when the interactive prompt is cancelled", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation(((
			code?: string | number | null,
		) => {
			throw new Error(`exit:${code ?? 0}`);
		}) as never);

		try {
			promptMocks.select.mockResolvedValue("base-ui");
			promptMocks.isCancel.mockReturnValue(true);

			await expect(uiLibraryStep.execute({ web: "nextjs" })).rejects.toThrow(
				"exit:1",
			);

			expect(promptMocks.cancel).toHaveBeenCalledWith(
				"You've extinguished the forge.",
			);
		} finally {
			exit.mockRestore();
		}
	});
});
