import { CommandProbe, CommandProbeError } from "@ryuugg/core";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import addonsStep from "../src/steps/addons/select";
import { SKIP } from "../src/steps/types";

const promptMocks = vi.hoisted(() => ({
	multiselect: vi.fn(),
	warn: vi.fn(),
}));

const catalogMocks = vi.hoisted(() => ({
	getCatalogEntry: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
	isCancel: () => false,
	log: { warn: promptMocks.warn },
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

afterEach(() => {
	vi.restoreAllMocks();
});

beforeEach(() => {
	vi.spyOn(CommandProbe, "readVersion").mockReturnValue(
		Effect.succeed("24.24.0"),
	);

	promptMocks.multiselect.mockReset();
	promptMocks.warn.mockReset();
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
					hint: "Deploy manually with GitHub CI and one deployment provider.",
					label: "GitHub Deploy",
					value: "github-deploy",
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
					hint: "Configure a Next.js app for Vercel.",
					label: "Vercel Web",
					value: "vercel-web",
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

	it("requires CI and a provider before accepting GitHub Deploy", async () => {
		const valid = ["github-ci", "vercel-web", "github-deploy"];
		promptMocks.multiselect
			.mockResolvedValueOnce(["github-deploy", "vercel-web"])
			.mockResolvedValueOnce(["github-ci", "github-deploy"])
			.mockResolvedValueOnce(valid);

		await expect(
			addonsStep.execute({ web: "nextjs", backend: "self" }),
		).resolves.toEqual(valid);
		expect(promptMocks.warn).toHaveBeenCalledTimes(2);
	});

	it("offers EAS Build for Expo without preselecting it", async () => {
		promptMocks.multiselect.mockResolvedValue(["expo-eas"]);

		await expect(addonsStep.execute({ mobile: "expo" })).resolves.toEqual([
			"expo-eas",
		]);

		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({
				initialValues: expect.not.arrayContaining(["expo-eas"]),
				options: expect.arrayContaining([
					expect.objectContaining({ value: "expo-eas" }),
				]),
			}),
		);
	});

	it("offers Cloudflare, Docker, Fly.io, Railway and Redis on pnpm Hono projects without preselecting them", async () => {
		promptMocks.multiselect.mockResolvedValue(["docker-api"]);

		await expect(
			addonsStep.execute({
				web: "tanstack-router",
				backend: "hono",
				packageManager: "pnpm",
			}),
		).resolves.toEqual(["docker-api"]);

		expect(generators.recommendedAddons).not.toContain("cloudflare-api");
		expect(generators.recommendedAddons).not.toContain("docker-api");
		expect(generators.recommendedAddons).not.toContain("fly-api");
		expect(generators.recommendedAddons).not.toContain("railway-api");

		expect(generators.recommendedAddons).not.toContain("redis-cache");
		expect(generators.recommendedAddons).not.toContain("local-services");

		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({
				initialValues: generators.recommendedAddons,
				options: expect.arrayContaining([
					expect.objectContaining({ value: "cloudflare-api" }),
					expect.objectContaining({ value: "docker-api" }),
					expect.objectContaining({ value: "fly-api" }),
					expect.objectContaining({ value: "railway-api" }),
					expect.objectContaining({ value: "redis-cache" }),
					expect.objectContaining({ value: "local-services" }),
				]),
			}),
		);
	});

	it("hides Cloudflare for stateful APIs and prompts again for a conflicting worker", async () => {
		const config = { web: "tanstack-router", backend: "hono" } as const;
		promptMocks.multiselect
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce(["cloudflare-api", "worker"])
			.mockResolvedValueOnce(["cloudflare-api"]);

		await addonsStep.execute({
			...config,
			database: "postgresql",
			orm: "drizzle",
		});

		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({
				options: expect.not.arrayContaining([
					expect.objectContaining({ value: "cloudflare-api" }),
				]),
			}),
		);

		await expect(addonsStep.execute(config)).resolves.toEqual([
			"cloudflare-api",
		]);

		expect(promptMocks.warn).toHaveBeenCalledWith(
			expect.stringMatching(/cloudflare-api.*worker/),
		);
	});

	it("hides Cloudflare when the project cannot run Wrangler", async () => {
		vi.mocked(CommandProbe.readVersion).mockReturnValue(
			Effect.succeed("22.18.0"),
		);

		promptMocks.multiselect.mockResolvedValue([]);
		await addonsStep.execute({ web: "tanstack-router", backend: "hono" });

		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({
				options: expect.not.arrayContaining([
					expect.objectContaining({ value: "cloudflare-api" }),
				]),
			}),
		);
	});

	it.each(["fly-api", "railway-api"])(
		"requires Docker API when selecting %s",
		async (provider) => {
			const pair = ["docker-api", provider];
			promptMocks.multiselect
				.mockResolvedValueOnce([provider])
				.mockResolvedValueOnce(pair);

			await expect(
				addonsStep.execute({ web: "tanstack-router", backend: "hono" }),
			).resolves.toEqual(pair);

			expect(promptMocks.warn).toHaveBeenCalledWith(
				expect.stringMatching(new RegExp(`${provider}.*docker-api`)),
			);
		},
	);

	it("offers local services with Redis and requires the pair without local PostgreSQL", async () => {
		const pair = ["local-services", "redis-cache"];
		promptMocks.multiselect
			.mockResolvedValueOnce(["local-services"])
			.mockResolvedValueOnce(pair);

		await expect(
			addonsStep.execute({ web: "tanstack-router", backend: "hono" }),
		).resolves.toEqual(pair);

		expect(promptMocks.warn).toHaveBeenCalledWith(
			expect.stringMatching(/local-services.*redis-cache/),
		);
	});

	it("lets users correct incompatible addons without losing their selections", async () => {
		const conflict = ["vscode", "docker-api", "worker"];
		const corrected = ["vscode", "worker"];
		promptMocks.multiselect
			.mockResolvedValueOnce(conflict)
			.mockResolvedValueOnce(corrected);

		await expect(
			addonsStep.execute({ web: "tanstack-router", backend: "hono" }),
		).resolves.toEqual(corrected);

		expect(promptMocks.warn).toHaveBeenCalledWith(
			expect.stringMatching(/docker-api.*worker/),
		);

		expect(promptMocks.multiselect).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({ initialValues: conflict }),
		);
	});

	it.each([
		{
			reason: "the Node version has no digest",
			probe: Effect.succeed("0.0.0"),
		},
		{
			reason: "the Node probe fails",
			probe: Effect.fail(
				new CommandProbeError({
					command: "node",
					reason: "probe-failed",
					detail: "Node unavailable",
				}),
			),
		},
	])("hides Docker providers when $reason", async ({ probe }) => {
		vi.mocked(CommandProbe.readVersion).mockReturnValue(probe);
		promptMocks.multiselect.mockResolvedValue([]);

		await addonsStep.execute({ web: "tanstack-router", backend: "hono" });
		expect(promptMocks.multiselect).toHaveBeenCalledWith(
			expect.objectContaining({
				options: expect.not.arrayContaining([
					expect.objectContaining({
						value: expect.stringMatching(/^(docker|fly|railway)-api$/),
					}),
				]),
			}),
		);
	});

	it("lets the user correct conflicting addon choices in the wizard", async () => {
		promptMocks.multiselect
			.mockResolvedValueOnce(["vercel-web", "worker"])
			.mockResolvedValueOnce(["vercel-web"]);

		await expect(
			addonsStep.execute({ web: "nextjs", backend: "self" }),
		).resolves.toEqual(["vercel-web"]);

		expect(promptMocks.warn).toHaveBeenCalledWith(
			expect.stringMatching(/vercel-web.*worker/),
		);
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
