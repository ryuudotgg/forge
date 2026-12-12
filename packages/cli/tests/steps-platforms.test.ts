import {
	loadDefinitionRegistry,
	webAppNameRuleIssue,
	webAppsSchema,
} from "@ryuugg/generators";
import { Result, Schema } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseCliArgs } from "../src/cli";
import { readFlags } from "../src/config/input";
import { orchestrate } from "../src/orchestrator";
import { endRun, runContext, startRun } from "../src/run";
import mobileStep from "../src/steps/platforms/mobile";
import platformsStep from "../src/steps/platforms/select";
import webStep from "../src/steps/platforms/web";
import webAppsStep, { webAppNameIssue } from "../src/steps/platforms/web-apps";
import webNameStep from "../src/steps/platforms/web-name";
import { type PartialConfig, SKIP } from "../src/steps/types";

const promptMocks = vi.hoisted(() => ({
	confirm: vi.fn(),
	isCancel: vi.fn<(value: unknown) => boolean>(() => false),
	logWarn: vi.fn(),
	multiselect: vi.fn(),
	select: vi.fn(),
	text: vi.fn<
		(options: {
			message: string;
			validate: (value: string | undefined) => string | undefined;
		}) => Promise<string | symbol>
	>(),
}));

const cancelMocks = vi.hoisted(() => ({
	cancel: vi.fn((): never => {
		throw new Error("Cancelled");
	}),
}));

vi.mock("@clack/prompts", () => ({
	confirm: promptMocks.confirm,
	isCancel: promptMocks.isCancel,
	log: { warn: promptMocks.logWarn },
	multiselect: promptMocks.multiselect,
	select: promptMocks.select,
	text: promptMocks.text,
}));

vi.mock("../src/utils/cancel", () => ({ cancel: cancelMocks.cancel }));

beforeEach(() => {
	promptMocks.confirm.mockReset();
	promptMocks.text.mockReset();
	promptMocks.isCancel.mockReset();
	promptMocks.isCancel.mockReturnValue(false);

	promptMocks.logWarn.mockReset();
	promptMocks.multiselect.mockReset();
	promptMocks.select.mockReset();
	cancelMocks.cancel.mockClear();
});

describe("primary web app name", () => {
	it.each([
		["", "Give this web app a name."],
		[
			"Vault",
			"Vault isn't a valid web app name. Start with a lowercase letter and use only lowercase letters, numbers and hyphens.",
		],
		[
			"2vault",
			"2vault isn't a valid web app name. Start with a lowercase letter and use only lowercase letters, numbers and hyphens.",
		],
		[
			"vault_tools",
			"vault_tools isn't a valid web app name. Start with a lowercase letter and use only lowercase letters, numbers and hyphens.",
		],
		["server", "server is reserved. Pick another name for this web app."],
	])("reports the name rule for %s", (name, sentence) => {
		expect(webAppNameRuleIssue(name)).toBe(sentence);
	});

	it("reports the addon id rule", () => {
		expect(webAppNameIssue("biome", ["biome"])).toBe(
			"biome is an addon id. Pick another name for this web app.",
		);

		expect(webAppNameRuleIssue("web")).toBeUndefined();
		expect(webAppNameRuleIssue("vault-tools2")).toBeUndefined();
	});

	it("prompts with an initial value and validates every rule", async () => {
		promptMocks.text.mockResolvedValue("vault");

		expect(webNameStep.dependencies).toEqual(["web"]);
		expect(webNameStep.shouldRun({})).toBe(false);
		expect(webNameStep.shouldRun({ web: "nextjs" })).toBe(true);
		await expect(webNameStep.execute({ web: "nextjs" })).resolves.toBe("vault");

		expect(promptMocks.text).toHaveBeenCalledWith({
			message: "What is the name of your web app?",
			initialValue: "web",
			validate: expect.any(Function),
		});

		const prompt = promptMocks.text.mock.calls[0]?.[0];
		expect(prompt?.validate("Vault")).toBe(webAppNameRuleIssue("Vault"));
		expect(prompt?.validate("server")).toBe(webAppNameRuleIssue("server"));
		expect(prompt?.validate("biome")).toBe(
			"biome is an addon id. Pick another name for this web app.",
		);

		expect(prompt?.validate("web")).toBeUndefined();
	});

	it.each(["web", "vault"])("keeps the wizard result %s", async (webName) => {
		promptMocks.text.mockResolvedValue(webName);
		const config = await orchestrate([webStep, webNameStep], {
			values: { web: "nextjs" },
			nones: new Set(),
		});

		expect(config).toEqual({ web: "nextjs", webName });
	});

	it("refuses a primary name a flag secondary already uses", async () => {
		promptMocks.text.mockResolvedValue("vault");
		await webNameStep.execute({
			web: "nextjs",
			webApps: [{ name: "admin", framework: "nextjs" }],
		});

		const prompt = promptMocks.text.mock.calls.at(-1)?.[0];
		expect(prompt?.validate("admin")).toBe(
			"admin names both the primary web app and a secondary one.",
		);

		expect(prompt?.validate("vault")).toBeUndefined();
	});

	it("cancels the primary name prompt", async () => {
		const cancelled = Symbol("cancelled");
		promptMocks.text.mockResolvedValue(cancelled);
		promptMocks.isCancel.mockImplementation((value) => value === cancelled);

		await expect(webNameStep.execute({ web: "nextjs" })).rejects.toThrow(
			"Cancelled",
		);
	});

	it("allows a secondary named web only with a differently named primary", async () => {
		promptMocks.confirm
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(false)
			.mockResolvedValueOnce(false);

		promptMocks.text.mockImplementation(async (prompt) => {
			expect(prompt.validate("web")).toBeUndefined();
			expect(prompt.validate("vault")).toBe(
				"vault names both the primary web app and a secondary one.",
			);

			return "web";
		});

		promptMocks.select.mockResolvedValue("nextjs");

		await expect(
			webAppsStep.execute({ web: "tanstack-router", webName: "vault" }),
		).resolves.toEqual([{ name: "web", framework: "nextjs" }]);
	});
});

describe("primary name flags", () => {
	it("parses a primary name beside both web frameworks", () => {
		const { values } = parseCliArgs([
			"create",
			"acme",
			"--web",
			"tanstack-router",
			"--web-name",
			"vault",
			"--web",
			"site=nextjs",
		]);

		expect(readFlags(values).values).toEqual({
			web: "tanstack-router",
			webName: "vault",
			webApps: [{ name: "site", framework: "nextjs" }],
		});
	});

	it.each(["Vault", "server"])("refuses %s even without a web flag", (name) => {
		const sentence = webAppNameRuleIssue(name);
		if (sentence === undefined) throw new Error("Missing Name Rule Sentence");
		expect(() => readFlags({ "web-name": name })).toThrow(sentence);
	});

	it("leaves name clashes to the merged config", () => {
		expect(
			readFlags({ web: ["nextjs", "web=tanstack-router"] }).values,
		).toEqual({
			web: "nextjs",
			webApps: [{ name: "web", framework: "tanstack-router" }],
		});

		expect(
			readFlags({
				web: ["nextjs", "web=tanstack-router"],
				"web-name": "vault",
			}).values,
		).toEqual({
			web: "nextjs",
			webName: "vault",
			webApps: [{ name: "web", framework: "tanstack-router" }],
		});
	});
});

describe("platforms step", () => {
	it("returns the interactive multiselect choice", async () => {
		promptMocks.multiselect.mockResolvedValue(["web"]);

		await expect(platformsStep.execute({})).resolves.toEqual(["web"]);

		expect(promptMocks.multiselect).toHaveBeenCalledWith({
			message: "What platforms do you want to support?",
			options: [
				{ label: "Web", value: "web" },
				{ label: "Desktop", value: "desktop", hint: "coming soon" },
				{ label: "Mobile", value: "mobile" },
			],
			required: true,
			initialValues: ["web"],
		});
	});

	it("starts with the platforms of frameworks already chosen", async () => {
		promptMocks.multiselect.mockResolvedValue(["web", "mobile"]);

		await platformsStep.execute({ web: "nextjs", mobile: "expo" });

		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({ initialValues: ["web", "mobile"] }),
		);
	});

	it("asks again when the selection drops a chosen framework's platform", async () => {
		promptMocks.multiselect
			.mockResolvedValueOnce(["web"])
			.mockResolvedValueOnce(["web", "mobile"]);

		await expect(
			platformsStep.execute({ web: "nextjs", mobile: "expo" }),
		).resolves.toEqual(["web", "mobile"]);

		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"A mobile framework needs the Mobile platform.",
		);

		expect(promptMocks.multiselect).toHaveBeenCalledTimes(2);
	});

	it("warns and re-prompts when an unavailable platform is selected", async () => {
		promptMocks.multiselect
			.mockResolvedValueOnce(["web", "desktop"])
			.mockResolvedValueOnce(["web"]);

		await expect(platformsStep.execute({})).resolves.toEqual(["web"]);

		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"We don't support Desktop yet.",
		);

		expect(promptMocks.multiselect).toHaveBeenCalledTimes(2);
	});

	it("lists every unsupported platform in one warning", async () => {
		promptMocks.multiselect
			.mockResolvedValueOnce(["web", "desktop", "mobile"])
			.mockResolvedValueOnce(["web", "mobile"]);

		await expect(platformsStep.execute({})).resolves.toEqual(["web", "mobile"]);

		expect(promptMocks.logWarn).toHaveBeenCalledTimes(1);
		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"We don't support Desktop yet.",
		);
	});

	it("cancels platform selection when the prompt is interrupted", async () => {
		promptMocks.multiselect.mockResolvedValue(Symbol("cancel"));
		promptMocks.isCancel.mockReturnValueOnce(true);

		await expect(platformsStep.execute({})).rejects.toThrow("Cancelled");

		expect(cancelMocks.cancel).toHaveBeenCalledTimes(1);
	});
});

describe("secondary web apps step", () => {
	it("runs after web selection", () => {
		expect(webAppsStep.id).toBe("webApps");
		expect(webAppsStep.group).toBe("platforms");
		expect(webAppsStep.configKey).toBe("webApps");
		expect(webAppsStep.dependencies).toEqual(["web", "webName"]);

		expect(webAppsStep.shouldRun({})).toBe(false);
		expect(webAppsStep.shouldRun({ platforms: ["mobile"] })).toBe(false);
		expect(webAppsStep.shouldRun({ platforms: ["web"] })).toBe(true);
	});

	it("declines secondary apps without changing the config", async () => {
		promptMocks.confirm.mockResolvedValue(false);
		await expect(webAppsStep.execute({ web: "nextjs" })).resolves.toBe(SKIP);
		expect(promptMocks.text).not.toHaveBeenCalled();
	});

	it("collects two secondary apps with separate client choices", async () => {
		promptMocks.confirm
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(false)
			.mockResolvedValueOnce(false);

		promptMocks.text
			.mockResolvedValueOnce("admin")
			.mockResolvedValueOnce("docs");

		promptMocks.select
			.mockResolvedValueOnce("nextjs")
			.mockResolvedValueOnce("react-router");

		await expect(
			webAppsStep.execute({ web: "tanstack-router" }),
		).resolves.toEqual([
			{ name: "admin", framework: "nextjs", client: true },
			{ name: "docs", framework: "react-router" },
		]);

		expect(promptMocks.confirm).toHaveBeenCalledWith({
			message: "Mark admin as an API client?",
			initialValue: false,
		});

		const first = promptMocks.text.mock.calls[0]?.[0];
		const second = promptMocks.text.mock.calls[1]?.[0];

		expect(first?.validate("web")).toBe(
			"web names both the primary web app and a secondary one.",
		);

		expect(first?.validate("Bad_Name")).toBe(
			"Bad_Name isn't a valid web app name. Start with a lowercase letter and use only lowercase letters, numbers and hyphens.",
		);

		expect(first?.validate(undefined)).toBe("Give this web app a name.");
		expect(first?.validate("")).toBe("Give this web app a name.");
		expect(first?.validate("settings")).toBeUndefined();

		expect(second?.validate("admin")).toBe(
			"admin is used by more than one web app.",
		);
	});

	it("asks each secondary's framework by name without a recommendation", async () => {
		promptMocks.confirm
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(false)
			.mockResolvedValueOnce(false);

		promptMocks.text.mockResolvedValue("admin");
		promptMocks.select.mockResolvedValue("react-router");

		await webAppsStep.execute({ web: "nextjs" });

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Which web framework should admin use?",
			options: [
				{ label: "Next.js", value: "nextjs" },
				{ label: "React Router", value: "react-router" },
				{ label: "TanStack Router", value: "tanstack-router" },
				{ label: "TanStack Start", value: "tanstack-start" },
			],
		});
	});

	it("refuses every first-party addon id as a new app name", async () => {
		promptMocks.confirm.mockResolvedValueOnce(true);
		promptMocks.text.mockResolvedValue(Symbol("cancel"));
		promptMocks.isCancel.mockImplementation(
			(value) => typeof value === "symbol",
		);

		await expect(
			webAppsStep.execute({ web: "tanstack-router" }),
		).rejects.toThrow("Cancelled");

		const validate = promptMocks.text.mock.calls[0]?.[0].validate;
		const addonIds = loadDefinitionRegistry().registry.addons.map(
			(addon) => addon.id,
		);

		expect(addonIds).toEqual(
			expect.arrayContaining(["biome", "tailwind", "drizzle"]),
		);

		for (const id of addonIds) expect(validate?.(id)).toBeDefined();

		expect(validate?.("biome")).toBe(
			"biome is an addon id. Pick another name for this web app.",
		);
	});

	it("produces the same secondary config as repeatable web flags", async () => {
		promptMocks.confirm
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(false)
			.mockResolvedValueOnce(false);

		promptMocks.text.mockResolvedValue("admin");
		promptMocks.select.mockResolvedValue("nextjs");
		const apps = await webAppsStep.execute({ web: "tanstack-router" });

		expect(
			readFlags(
				parseCliArgs(["--web", "tanstack-router", "--web", "admin=nextjs"])
					.values,
			).values,
		).toEqual({ web: "tanstack-router", webApps: apps });
	});

	it.each(["more", "name", "framework", "client"])(
		"cancels at %s before generation",
		async (stage) => {
			const cancelled = Symbol("cancel");
			promptMocks.isCancel.mockImplementation(
				(value: unknown) => value === cancelled,
			);

			promptMocks.confirm
				.mockResolvedValueOnce(stage === "more" ? cancelled : true)
				.mockResolvedValueOnce(stage === "client" ? cancelled : false);

			promptMocks.text.mockResolvedValue(
				stage === "name" ? cancelled : "admin",
			);

			promptMocks.select.mockResolvedValue(
				stage === "framework" ? cancelled : "nextjs",
			);

			const generate = vi.fn();

			await expect(
				orchestrate(
					[
						webAppsStep,
						{
							id: "generate",
							group: "generate",
							configKey: null,
							shouldRun: () => true,
							execute: generate,
						},
					],
					{
						values: { platforms: ["web"], web: "nextjs" },
						nones: new Set(),
					},
				),
			).rejects.toThrow("Cancelled");

			expect(cancelMocks.cancel).toHaveBeenCalledOnce();
			expect(generate).not.toHaveBeenCalled();
		},
	);

	const enterAnswers: ReadonlyArray<[PartialConfig, PartialConfig]> = [
		[{}, { platforms: ["web"], web: "nextjs", webName: "web" }],
		[{ platforms: ["mobile"] }, { platforms: ["mobile"], mobile: "expo" }],
	];

	it.each(enterAnswers)(
		"takes the Enter answers from %j without asking",
		async (values, expected) => {
			startRun(runContext("apply", "default"));
			try {
				const config = await orchestrate(
					[platformsStep, webStep, webNameStep, webAppsStep, mobileStep],
					{ values, nones: new Set() },
				);

				expect(config).toEqual(expected);
			} finally {
				endRun();
			}

			expect(promptMocks.multiselect).not.toHaveBeenCalled();
			expect(promptMocks.select).not.toHaveBeenCalled();
			expect(promptMocks.confirm).not.toHaveBeenCalled();
		},
	);

	it.each([
		[
			{ name: "admin", framework: "nextjs" },
			{ name: "admin", framework: "nextjs" },
		],
		[{ name: "Admin", framework: "nextjs" }],
		[{ name: "2admin", framework: "nextjs" }],
		[{ name: "admin_tools", framework: "nextjs" }],
		[{ name: "admin", framework: "unknown" }],
		[{ name: "admin", framework: "nextjs", client: "yes" }],
	])("rejects invalid secondary apps %j", (...apps) => {
		expect(
			Result.isFailure(Schema.decodeUnknownResult(webAppsSchema)(apps)),
		).toBe(true);
	});

	it("accepts valid secondary apps and an empty list", () => {
		for (const apps of [
			[],
			[{ name: "web", framework: "nextjs" }],
			[{ name: "admin-tools", framework: "nextjs" }],
			[{ name: "admin", framework: "nextjs", client: true }],
		])
			expect(
				Result.isSuccess(Schema.decodeUnknownResult(webAppsSchema)(apps)),
			).toBe(true);
	});
});

describe("web step", () => {
	it("only runs when web is a selected platform", () => {
		expect(webStep.shouldRun({})).toBe(false);
		expect(webStep.shouldRun({ platforms: ["mobile"] })).toBe(false);
		expect(webStep.shouldRun({ platforms: ["web"] })).toBe(true);
	});

	it("recommends the first option and returns the interactive choice", async () => {
		promptMocks.select.mockResolvedValue("nextjs");

		await expect(webStep.execute({})).resolves.toBe("nextjs");

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "What is your preferred web framework?",
			options: [
				{ label: "Next.js (Recommended)", value: "nextjs" },
				{ label: "React Router", value: "react-router" },
				{ label: "TanStack Router", value: "tanstack-router" },
				{
					label: "TanStack Start",
					value: "tanstack-start",
				},
			],
		});
	});
});

describe("mobile step", () => {
	it("only runs when mobile is a selected platform", () => {
		expect(mobileStep.shouldRun({})).toBe(false);
		expect(mobileStep.shouldRun({ platforms: ["desktop"] })).toBe(false);
		expect(mobileStep.shouldRun({ platforms: ["mobile"] })).toBe(true);
	});

	it("recommends the first option and returns the interactive choice", async () => {
		promptMocks.select.mockResolvedValue("expo");

		await expect(mobileStep.execute({})).resolves.toBe("expo");

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "What is your preferred mobile framework?",
			options: [
				{ label: "Expo (Recommended)", value: "expo" },
				{ label: "React Native", value: "react-native", hint: "coming soon" },
			],
		});
	});

	it("warns and re-prompts when React Native is selected", async () => {
		promptMocks.select
			.mockResolvedValueOnce("react-native")
			.mockResolvedValueOnce("expo");

		await expect(mobileStep.execute({})).resolves.toBe("expo");

		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"We don't support React Native yet.",
		);

		expect(promptMocks.select).toHaveBeenCalledTimes(2);
	});

	it("cancels the mobile prompt when interrupted", async () => {
		promptMocks.select.mockResolvedValue(Symbol("cancel"));
		promptMocks.isCancel.mockReturnValueOnce(true);

		await expect(mobileStep.execute({})).rejects.toThrow("Cancelled");

		expect(cancelMocks.cancel).toHaveBeenCalledTimes(1);
	});
});
