import { formatSchemaError } from "@ryuugg/core";
import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { createInputSchema, noneInput } from "../src/config-schema";

function issues(input: unknown): ReadonlyArray<string> {
	const result = Schema.decodeUnknownResult(createInputSchema)(input, {
		onExcessProperty: "error",
	});

	return Result.isFailure(result)
		? formatSchemaError(result.failure, input).map((issue) => issue.message)
		: [];
}

describe("the create config schema", () => {
	it("accepts a spaced name, an npm slug and a bare relative path", () => {
		expect(
			issues({
				name: "My Company Platform",
				slug: "my-company-platform",
				path: "my-app",
			}),
		).toEqual([]);
	});

	it.each([
		[
			{ slug: "My Slug" },
			'"My Slug" isn\'t a valid npm package name. Use lowercase letters, numbers, hyphens, dots and underscores, and start with a letter or a number.',
		],
		[
			{ slug: "_private" },
			'"_private" isn\'t a valid npm package name. Use lowercase letters, numbers, hyphens, dots and underscores, and start with a letter or a number.',
		],
		[
			{ slug: "node_modules" },
			'"node_modules" is reserved by npm or Node.js, so pick another slug.',
		],
		[
			{ slug: "-demo" },
			'"-demo" isn\'t a valid npm package name. Use lowercase letters, numbers, hyphens, dots and underscores, and start with a letter or a number.',
		],
		[
			{ path: "C:../outside" },
			'"C:../outside" names a drive, so pick a path inside the working directory, like my-app.',
		],
		[
			{ path: "-" },
			'"-" starts with a hyphen, which a shell reads as an option, so pick another path.',
		],
		[
			{ name: "x".repeat(215) },
			"Your project name can be at most 214 characters long.",
		],
		[
			{ path: "/srv/app" },
			'"/srv/app" is an absolute path, so pick one inside the working directory, like my-app.',
		],
		[
			{ path: "C:\\app" },
			'"C:\\\\app" is an absolute path, so pick one inside the working directory, like my-app.',
		],
		[
			{ path: "apps/../../app" },
			'"apps/../../app" leaves the working directory, so pick a path inside it.',
		],
	])("refuses %j with a sentence", (config, sentence) => {
		expect(issues(config)).toEqual([sentence]);
	});

	it("refuses a path that only stays inside when backslashes separate", () => {
		expect(issues({ path: String.raw`work\area/../../neighbor` })).toEqual([
			'"work\\\\area/../../neighbor" leaves the working directory, so pick a path inside it.',
		]);
	});

	it("counts a name in characters, not UTF-16 units", () => {
		expect(issues({ name: "😀".repeat(214) })).toEqual([]);
	});

	it("keeps a path that climbs back inside the working directory", () => {
		expect(issues({ path: "apps/../my-app" })).toEqual([]);
	});

	it("refuses a key it doesn't define", () => {
		expect(issues({ name: "x", linterr: "biome" })).not.toEqual([]);
	});

	it("accepts none for every part a project can leave out", () => {
		expect(issues({ name: "x", ...noneInput() })).toEqual([]);
	});
});
