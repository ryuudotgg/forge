import { databaseProviders, postgresProviderIdsFor } from "@ryuugg/generators";
import { beforeEach, describe, expect, it, vi } from "vitest";
import databaseStep from "../src/steps/data/database";
import databaseProviderStep from "../src/steps/data/database-provider";
import ormStep from "../src/steps/data/orm";
import { SKIP } from "../src/steps/types";

const promptMocks = vi.hoisted(() => ({
	cancel: vi.fn(),
	isCancel: vi.fn(),
	select: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
	cancel: promptMocks.cancel,
	isCancel: promptMocks.isCancel,
	select: promptMocks.select,
}));

describe("database step", () => {
	beforeEach(() => {
		promptMocks.cancel.mockReset();
		promptMocks.isCancel.mockReset();
		promptMocks.select.mockReset();
		promptMocks.isCancel.mockReturnValue(false);
	});

	it("only runs when a non-convex backend is selected", () => {
		expect(databaseStep.shouldRun({})).toBe(false);
		expect(databaseStep.shouldRun({ backend: "convex" })).toBe(false);
		expect(databaseStep.shouldRun({ backend: "hono" })).toBe(true);
	});

	it("returns the selected database", async () => {
		promptMocks.select.mockResolvedValue("mysql");

		await expect(databaseStep.execute({})).resolves.toBe("mysql");

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "What is your preferred database?",
			options: [
				{ label: "MySQL", value: "mysql" },
				{ label: "PostgreSQL", value: "postgresql" },
				{ label: "SQLite", value: "sqlite" },
				{ label: "None", value: "none" },
			],
		});
	});

	it("skips when none is selected", async () => {
		promptMocks.select.mockResolvedValue("none");
		await expect(databaseStep.execute({})).resolves.toBe(SKIP);
	});
});

describe("orm step", () => {
	beforeEach(() => {
		promptMocks.cancel.mockReset();
		promptMocks.isCancel.mockReset();
		promptMocks.select.mockReset();
		promptMocks.isCancel.mockReturnValue(false);
	});

	it("only runs when a database is selected", () => {
		expect(ormStep.shouldRun({})).toBe(false);
		expect(ormStep.shouldRun({ database: "sqlite" })).toBe(true);
	});

	it("returns the selected orm", async () => {
		promptMocks.select.mockResolvedValue("drizzle");

		await expect(ormStep.execute({})).resolves.toBe("drizzle");

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "What is your preferred ORM?",
			options: [
				{ label: "Drizzle ORM", value: "drizzle" },
				{ label: "Prisma", value: "prisma" },
				{ label: "None", value: "none" },
			],
		});
	});

	it("skips when none is selected", async () => {
		promptMocks.select.mockResolvedValue("none");
		await expect(ormStep.execute({})).resolves.toBe(SKIP);
	});
});

describe("databaseProvider step", () => {
	beforeEach(() => {
		promptMocks.cancel.mockReset();
		promptMocks.isCancel.mockReset();
		promptMocks.select.mockReset();
		promptMocks.isCancel.mockReturnValue(false);
	});

	it("offers PlanetScale for mysql", async () => {
		promptMocks.select.mockResolvedValue("none");

		await databaseProviderStep.execute({ database: "mysql" });

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Do you want a managed MySQL database?",
			options: [
				{ label: "PlanetScale", value: "planetscale" },
				{ label: "None", value: "none" },
			],
		});
	});

	it("offers Turso for sqlite", async () => {
		promptMocks.select.mockResolvedValue("none");

		await databaseProviderStep.execute({ database: "sqlite" });

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Do you want a managed SQLite database?",
			options: [
				{ label: "Turso", value: "turso" },
				{ label: "None", value: "none" },
			],
		});
	});

	it("omits Prisma Postgres from the postgres providers for drizzle", async () => {
		promptMocks.select.mockResolvedValue("none");

		await databaseProviderStep.execute({
			database: "postgresql",
			orm: "drizzle",
		});

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Do you want a managed PostgreSQL database?",
			options: [
				...postgresProviderIdsFor("drizzle").map((provider) => ({
					label: databaseProviders.label(provider),
					value: provider,
				})),
				{ label: "None", value: "none" },
			],
		});

		expect(promptMocks.select).toHaveBeenCalledWith(
			expect.objectContaining({
				options: expect.not.arrayContaining([
					{ label: "Prisma Postgres", value: "prisma-postgres" },
				]),
			}),
		);
	});

	it("adds Prisma Postgres to the postgres providers for prisma", async () => {
		promptMocks.select.mockResolvedValue("none");

		await databaseProviderStep.execute({
			database: "postgresql",
			orm: "prisma",
		});

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Do you want a managed PostgreSQL database?",
			options: [
				...postgresProviderIdsFor("prisma").map((provider) => ({
					label: databaseProviders.label(provider),
					value: provider,
				})),
				{ label: "None", value: "none" },
			],
		});

		expect(promptMocks.select).toHaveBeenCalledWith(
			expect.objectContaining({
				options: expect.arrayContaining([
					{ label: "Prisma Postgres", value: "prisma-postgres" },
				]),
			}),
		);
	});

	it("returns the selected provider", async () => {
		promptMocks.select.mockResolvedValue("turso");

		await expect(
			databaseProviderStep.execute({ database: "sqlite" }),
		).resolves.toBe("turso");
	});

	it("skips when none is selected", async () => {
		promptMocks.select.mockResolvedValue("none");

		await expect(
			databaseProviderStep.execute({ database: "mysql" }),
		).resolves.toBe(SKIP);
	});

	it("skips interactively when no database was chosen", async () => {
		await expect(databaseProviderStep.execute({})).resolves.toBe(SKIP);
		expect(promptMocks.select).not.toHaveBeenCalled();
	});

	it("exits when the provider prompt is cancelled", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation(((
			code?: string | number | null,
		) => {
			throw new Error(`exit:${code ?? 0}`);
		}) as never);

		try {
			promptMocks.select.mockResolvedValue(Symbol.for("clack:cancel"));
			promptMocks.isCancel.mockReturnValue(true);

			await expect(
				databaseProviderStep.execute({ database: "mysql" }),
			).rejects.toThrow("exit:1");

			expect(promptMocks.cancel).toHaveBeenCalledWith(
				"You've extinguished the forge.",
			);
		} finally {
			exit.mockRestore();
		}
	});
});
