import { describe, expect, it } from "vitest";
import { overlay, readConfigRecord, readFlags } from "../src/config/input";

function given(file: Record<string, unknown>, flags: Record<string, string>) {
	const fromFlags = readFlags(flags);
	return overlay(readConfigRecord(file, fromFlags), fromFlags);
}

describe("config input", () => {
	it("reads none from a file and a flag as an answered key with no value", () => {
		const input = given({ linter: "None", addons: [] }, { database: "none" });
		expect(input.values).toEqual({});
		expect([...input.nones].toSorted()).toEqual([
			"addons",
			"database",
			"linter",
		]);
	});

	it("lets a flag value replace a file none, and a flag none replace a file value", () => {
		const input = given(
			{ linter: "none", database: "mysql" },
			{ linter: "oxc", database: "none" },
		);

		expect(input.values).toEqual({ linter: "oxc" });
		expect([...input.nones]).toEqual(["database"]);
	});

	it("names the setting a file value breaks", () => {
		expect(() => readConfigRecord({ installDeps: "yes" })).toThrow(
			expect.objectContaining({
				issues: ['"installDeps": Expected boolean, actual "yes"'],
			}),
		);
	});

	it("ignores the $schema key an editor reads", () => {
		expect(readConfigRecord({ $schema: "./forge.schema.json" }).values).toEqual(
			{},
		);
	});

	it("refuses a misspelled key inside a web app", () => {
		expect(() =>
			readConfigRecord({
				web: "nextjs",
				webApps: [{ name: "admin", framework: "nextjs", clinet: true }],
			}),
		).toThrow(expect.objectContaining({ issues: expect.any(Array) }));
	});

	it("keeps a commit message exactly as a file gives it", () => {
		expect(readConfigRecord({ gitInit: "  subject" }).values).toEqual({
			gitInit: "  subject",
		});
	});

	it("trims the name and path a file gives", () => {
		expect(
			readConfigRecord({ name: "  Acme ", path: " my-app " }).values,
		).toEqual({ name: "Acme", path: "my-app" });
	});
});
