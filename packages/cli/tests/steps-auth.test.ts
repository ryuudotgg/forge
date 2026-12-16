import { authPlugins } from "@ryuugg/generators";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { orchestrate } from "../src/orchestrator";
import authMethodsStep from "../src/steps/auth/methods";
import authPluginsStep from "../src/steps/auth/plugins";
import authenticationStep from "../src/steps/auth/provider";
import { type PartialConfig, SKIP, type Step } from "../src/steps/types";

const promptMocks = vi.hoisted(() => ({
	cancel: vi.fn(),
	isCancel: vi.fn(),
	logWarn: vi.fn(),
	multiselect: vi.fn(),
	select: vi.fn(),
}));

const cancelMocks = vi.hoisted(() => ({
	cancel: vi.fn((): never => {
		throw new Error("Cancelled");
	}),
}));

vi.mock("@clack/prompts", () => ({
	cancel: promptMocks.cancel,
	isCancel: promptMocks.isCancel,
	log: { warn: promptMocks.logWarn },
	multiselect: promptMocks.multiselect,
	select: promptMocks.select,
}));

vi.mock("../src/utils/cancel", () => ({ cancel: cancelMocks.cancel }));

function rawConfig(values: { [key: string]: unknown }): PartialConfig {
	const config: PartialConfig = {};
	return Object.assign(config, values);
}

describe("auth methods step", () => {
	beforeEach(() => {
		promptMocks.multiselect.mockReset();
		promptMocks.isCancel.mockReset();
		promptMocks.logWarn.mockReset();
		cancelMocks.cancel.mockClear();
		promptMocks.isCancel.mockReturnValue(false);
	});

	it("runs only for Better Auth", () => {
		expect(authMethodsStep.shouldRun({ authentication: "better-auth" })).toBe(
			true,
		);

		for (const authentication of ["authjs", "workos", "clerk", undefined])
			expect(authMethodsStep.shouldRun(rawConfig({ authentication }))).toBe(
				false,
			);

		expect(authMethodsStep).toMatchObject({
			id: "authMethods",
			configKey: "authMethods",
			group: "auth",
			dependencies: ["authentication"],
		});
	});

	it("returns the selection and requires at least one method", async () => {
		promptMocks.multiselect.mockResolvedValue(["email-password", "google"]);

		await expect(authMethodsStep.execute({ web: "nextjs" })).resolves.toEqual([
			"email-password",
			"google",
		]);

		expect(promptMocks.multiselect).toHaveBeenCalledWith({
			message: "How should people sign in?",
			required: true,
			initialValues: ["google", "apple"],
			options: [
				{ label: "Email and password", value: "email-password" },
				{ label: "Google", value: "google" },
				{ label: "Apple", value: "apple" },
				{ label: "Passkey", value: "passkey" },
				{ label: "Email OTP", value: "email-otp" },
				{ label: "Magic link", value: "magic-link" },
			],
		});
	});

	it("omits passkeys without a web app", async () => {
		promptMocks.multiselect.mockResolvedValue(["email-password"]);

		await authMethodsStep.execute({
			mobile: "expo",
			authMethods: ["email-password", "passkey", "email-otp", "magic-link"],
		});

		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({
				initialValues: ["email-password", "email-otp", "magic-link"],
				options: [
					{ label: "Email and password", value: "email-password" },
					{ label: "Google", value: "google" },
					{ label: "Apple", value: "apple" },
					{ label: "Email OTP", value: "email-otp" },
					{ label: "Magic link", value: "magic-link" },
				],
			}),
		);
	});

	it.each([["passkey"], ["passkey", "passkey"]])(
		"warns and retries passkey-only selection %j",
		async (...selection) => {
			promptMocks.multiselect
				.mockResolvedValueOnce(selection)
				.mockResolvedValueOnce(["email-password", "passkey"]);

			await expect(
				authMethodsStep.execute({ web: "nextjs", authMethods: ["passkey"] }),
			).resolves.toEqual(["email-password", "passkey"]);

			expect(promptMocks.logWarn).toHaveBeenCalledWith(
				"Passkeys need another sign-in method to create accounts.",
			);

			expect(promptMocks.multiselect).toHaveBeenCalledTimes(2);
			expect(promptMocks.multiselect).toHaveBeenCalledWith(
				expect.objectContaining({ initialValues: ["passkey"] }),
			);
		},
	);

	it.each([
		{ backend: "hono" },
		{ backend: "self", web: "nextjs", mobile: "expo" },
	])(
		"defaults to passwords for standalone and Expo configs %j",
		async (config) => {
			promptMocks.multiselect.mockResolvedValue(["google"]);

			await authMethodsStep.execute(rawConfig(config));

			expect(promptMocks.multiselect).toHaveBeenCalledWith(
				expect.objectContaining({
					initialValues: ["email-password", "google", "apple"],
				}),
			);
		},
	);

	it("defaults to social methods for a self-hosted web app", async () => {
		promptMocks.multiselect.mockResolvedValue(["apple"]);

		await authMethodsStep.execute({ backend: "self", web: "nextjs" });

		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({
				initialValues: ["google", "apple"],
			}),
		);
	});

	it.each([[], ["unknown"]].map((selection) => ({ selection })))(
		"warns and retries an invalid selection $selection",
		async ({ selection }) => {
			promptMocks.multiselect
				.mockResolvedValueOnce(selection)
				.mockResolvedValueOnce(["apple"]);

			await expect(authMethodsStep.execute({})).resolves.toEqual(["apple"]);

			expect(promptMocks.logWarn).toHaveBeenCalledWith(
				"Choose at least one supported sign-in method.",
			);

			expect(promptMocks.multiselect).toHaveBeenCalledTimes(2);
		},
	);

	it("cancels when interrupted", async () => {
		promptMocks.multiselect.mockResolvedValue(Symbol("cancel"));
		promptMocks.isCancel.mockReturnValueOnce(true);

		await expect(authMethodsStep.execute({})).rejects.toThrow("Cancelled");

		expect(cancelMocks.cancel).toHaveBeenCalledTimes(1);
	});

	it("rejects a preconfigured empty list at config decoding", async () => {
		await expect(
			orchestrate([authenticationStep, authMethodsStep], {
				values: {
					authentication: "better-auth",
					authMethods: [],
					backend: "self",
					orm: "drizzle",
					web: "nextjs",
				},
				nones: new Set(),
			}),
		).rejects.toThrow("Invalid Configuration:");

		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});
});

describe("auth plugins step", () => {
	beforeEach(() => {
		promptMocks.multiselect.mockReset();
		promptMocks.isCancel.mockReset();
		promptMocks.logWarn.mockReset();
		cancelMocks.cancel.mockClear();
		promptMocks.isCancel.mockReturnValue(false);
	});

	it("runs only for Better Auth", () => {
		expect(authPluginsStep.shouldRun({ authentication: "better-auth" })).toBe(
			true,
		);

		for (const authentication of ["authjs", "workos", "clerk", undefined])
			expect(authPluginsStep.shouldRun(rawConfig({ authentication }))).toBe(
				false,
			);

		expect(authPluginsStep).toMatchObject({
			id: "authPlugins",
			configKey: "authPlugins",
			group: "auth",
			dependencies: ["authentication", "authMethods"],
		});
	});

	it("returns the optional selection", async () => {
		promptMocks.multiselect.mockResolvedValue(["username", "admin"]);

		await expect(
			authPluginsStep.execute({
				authentication: "better-auth",
				authMethods: ["email-password"],
			}),
		).resolves.toEqual(["username", "admin"]);

		expect(promptMocks.multiselect).toHaveBeenCalledWith({
			message: "Which Better Auth plugins do you want?",
			required: false,
			initialValues: [],
			options: [
				{ label: "Two-factor", value: "two-factor" },
				{ label: "Username", value: "username" },
				{ label: "Admin", value: "admin" },
				{ label: "Organization", value: "organization" },
				{ label: "Polar", value: "polar" },
			],
		});
	});

	it("accepts both new plugins with passwords", async () => {
		promptMocks.multiselect.mockResolvedValue(["two-factor", "organization"]);

		await expect(
			authPluginsStep.execute({
				authentication: "better-auth",
				authMethods: ["email-password"],
			}),
		).resolves.toEqual(["two-factor", "organization"]);

		expect(promptMocks.logWarn).not.toHaveBeenCalled();
	});

	it("removes two-factor without passwords and retains organization", async () => {
		promptMocks.multiselect
			.mockResolvedValueOnce(["two-factor", "organization"])
			.mockResolvedValueOnce(["organization"]);

		await expect(
			authPluginsStep.execute({
				authentication: "better-auth",
				authMethods: ["google"],
			}),
		).resolves.toEqual(["organization"]);

		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"Two-factor needs this sign-in method: Email and password.",
		);

		expect(promptMocks.multiselect).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({ initialValues: ["organization"] }),
		);
	});

	it("removes two-factor beside email sign-ins and retains organization", async () => {
		promptMocks.multiselect
			.mockResolvedValueOnce(["two-factor", "organization"])
			.mockResolvedValueOnce(["organization"]);

		await expect(
			authPluginsStep.execute({
				authentication: "better-auth",
				authMethods: ["email-password", "magic-link"],
			}),
		).resolves.toEqual(["organization"]);

		expect(promptMocks.logWarn).toHaveBeenCalledOnce();
		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"Two-factor doesn't work with Magic link, because that sign-in skips the second factor.",
		);

		expect(promptMocks.multiselect).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({ initialValues: ["organization"] }),
		);
	});

	it("cancels after rejecting two-factor without passwords", async () => {
		promptMocks.multiselect
			.mockResolvedValueOnce(["two-factor"])
			.mockResolvedValueOnce(Symbol("cancel"));

		promptMocks.isCancel.mockReturnValueOnce(false).mockReturnValueOnce(true);

		await expect(
			authPluginsStep.execute({
				authentication: "better-auth",
				authMethods: ["google"],
			}),
		).rejects.toThrow("Cancelled");

		expect(cancelMocks.cancel).toHaveBeenCalledTimes(1);
	});

	it("accepts Polar without a sign-in method", async () => {
		promptMocks.multiselect.mockResolvedValue(["polar"]);

		await expect(
			authPluginsStep.execute({ authentication: "better-auth" }),
		).resolves.toEqual(["polar"]);

		expect(promptMocks.logWarn).not.toHaveBeenCalled();
	});

	it("skips an empty selection", async () => {
		promptMocks.multiselect.mockResolvedValue([]);
		await expect(authPluginsStep.execute({})).resolves.toBe(SKIP);
		expect(promptMocks.logWarn).not.toHaveBeenCalled();
	});

	it("cancels when interrupted", async () => {
		promptMocks.multiselect.mockResolvedValue(Symbol("cancel"));
		promptMocks.isCancel.mockReturnValueOnce(true);

		await expect(authPluginsStep.execute({})).rejects.toThrow("Cancelled");

		expect(cancelMocks.cancel).toHaveBeenCalledTimes(1);
	});

	it("warns and removes plugins with unmet requirements before retrying", async () => {
		promptMocks.multiselect
			.mockResolvedValueOnce(["username", "admin"])
			.mockResolvedValueOnce(["admin"]);

		await expect(
			authPluginsStep.execute({
				authentication: "better-auth",
				authMethods: ["google", "apple"],
			}),
		).resolves.toEqual(["admin"]);

		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"Username needs this sign-in method: Email and password.",
		);

		expect(promptMocks.multiselect).toHaveBeenCalledTimes(2);
		expect(promptMocks.multiselect).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({ initialValues: ["admin"] }),
		);
	});

	it("warns and drops unsupported plugins before retrying", async () => {
		const available = vi
			.spyOn(authPlugins, "available")
			.mockImplementation((plugin) => plugin !== "admin");

		promptMocks.multiselect
			.mockResolvedValueOnce(["username", "admin"])
			.mockResolvedValueOnce(["username"]);

		try {
			await expect(
				authPluginsStep.execute({
					authentication: "better-auth",
					authMethods: ["email-password"],
				}),
			).resolves.toEqual(["username"]);

			expect(promptMocks.logWarn).toHaveBeenCalledWith(
				"Choose only the plugins we support today.",
			);

			expect(promptMocks.multiselect).toHaveBeenNthCalledWith(
				2,
				expect.objectContaining({ initialValues: ["username"] }),
			);
		} finally {
			available.mockRestore();
		}
	});
});

describe("authentication step", () => {
	beforeEach(() => {
		promptMocks.cancel.mockReset();
		promptMocks.isCancel.mockReset();
		promptMocks.logWarn.mockReset();
		promptMocks.select.mockReset();

		promptMocks.isCancel.mockReturnValue(false);
	});

	it("requires an ORM and API host for Better Auth", () => {
		expect(authenticationStep.shouldRun({})).toBe(false);
		expect(authenticationStep.shouldRun({ orm: "drizzle" })).toBe(false);
		expect(
			authenticationStep.shouldRun({
				backend: "self",
				orm: "drizzle",
				web: "nextjs",
			}),
		).toBe(true);
	});

	it("requires a backend for web frameworks without self-host support", () => {
		expect(
			authenticationStep.shouldRun({ orm: "drizzle", web: "tanstack-router" }),
		).toBe(false);

		expect(
			authenticationStep.shouldRun({
				backend: "self",
				orm: "drizzle",
				web: "tanstack-router",
			}),
		).toBe(false);

		expect(
			authenticationStep.shouldRun({
				backend: "hono",
				orm: "drizzle",
				web: "tanstack-router",
			}),
		).toBe(true);
	});

	it("still runs when a self-hosting web framework has no backend", () => {
		for (const web of ["nextjs", "react-router", "tanstack-start"] as const)
			expect(authenticationStep.shouldRun({ orm: "drizzle", web })).toBe(true);
	});

	it("validates pre-supplied auth before generation", async () => {
		const generate = vi.fn(async () => undefined);
		const generateStep: Step = {
			configKey: null,
			execute: generate,
			group: "generate",
			id: "generate",
			shouldRun: () => true,
		};

		const initialConfig = {
			authentication: "better-auth" as const,
			backend: "self" as const,
			orm: "drizzle" as const,
			web: "tanstack-router" as const,
		};

		expect(authenticationStep.shouldRun(initialConfig)).toBe(true);
		await expect(
			orchestrate([authenticationStep, generateStep], {
				values: initialConfig,
				nones: new Set(),
			}),
		).rejects.toThrow(
			"Better Auth needs a backend. TanStack Router can't host it; add a backend framework.",
		);

		expect(generate).not.toHaveBeenCalled();
	});

	it("offers hosted sign-in without an ORM and defaults to no auth", async () => {
		promptMocks.select.mockResolvedValue("workos");

		const config = await orchestrate(
			[authenticationStep, authMethodsStep, authPluginsStep],
			{
				values: { web: "nextjs", backend: "self" },
				nones: new Set(["database", "orm", "rpc"]),
			},
		);

		expect(config.authentication).toBe("workos");
		expect(promptMocks.select).toHaveBeenCalledWith(
			expect.objectContaining({
				initialValue: "none",
				options: [
					{ label: "WorkOS", value: "workos" },
					{ label: "None", value: "none" },
				],
			}),
		);
	});

	it("returns the selected provider", async () => {
		promptMocks.select.mockResolvedValue("better-auth");

		await expect(authenticationStep.execute({})).resolves.toBe("better-auth");

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "What is your preferred way to handle authentication?",
			options: [
				{ label: "Better Auth", value: "better-auth" },
				{ label: "Auth.js", value: "authjs", hint: "coming soon" },
				{ label: "Clerk", value: "clerk", hint: "coming soon" },
				{ label: "None", value: "none" },
			],
		});
	});

	it("explains and re-prompts when an unavailable provider is selected", async () => {
		promptMocks.select
			.mockResolvedValueOnce("clerk")
			.mockResolvedValueOnce("better-auth");

		await expect(authenticationStep.execute({})).resolves.toBe("better-auth");

		expect(promptMocks.logWarn).toHaveBeenCalledWith(
			"We don't support Clerk yet.",
		);

		expect(promptMocks.select).toHaveBeenCalledTimes(2);
	});

	it("skips when none is selected", async () => {
		promptMocks.select.mockResolvedValue("none");
		await expect(authenticationStep.execute({})).resolves.toBe(SKIP);
	});
});
