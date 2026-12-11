import { type ApplyRefusal, ApplyRefused } from "@ryuugg/core";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { refusalWithGuidance } from "../src/commands/resolution";
import refusals from "./fixtures/apply-refusals.json" with { type: "json" };

const RefusalCase = Schema.Struct({
	name: Schema.String,
	guidance: Schema.String,
	refused: ApplyRefused,
});

const cases = refusals.map((entry) =>
	Schema.decodeUnknownSync(RefusalCase)({
		name: entry.name,
		guidance: entry.guidance,
		refused: { ...entry, _tag: "ApplyRefused" },
	}),
);

describe("refusal guidance", () => {
	it.each(cases)("words $name", ({ refused, guidance }) => {
		expect(refusalWithGuidance(refused)).toBe(guidance);
	});

	it("tells a user their existing unmanaged file stays theirs", () => {
		const refusal: ApplyRefusal = {
			path: "loose.txt",
			reason: "unmanaged-file-exists",
			operation: "write",
			resolvedBy: ["user", "forge"],
		};

		const refused = new ApplyRefused({
			path: "loose.txt",
			message:
				"Forge cannot safely update these files:\nloose.txt already exists and is not managed by Forge.",
			preflight: {
				refusals: [refusal],
				conflicts: [],
				hasConflicts: false,
				hasManagedRefusals: false,
				hasManagedRemovals: false,
				hasUnmanagedRefusals: true,
				hasUnmanagedRemovals: false,
			},
		});

		expect(refusalWithGuidance(refused)).toBe(
			"Forge cannot safely update these files:\nloose.txt already exists and is not managed by Forge.\nRun again with --keep-user to keep your version wherever you and Forge disagree, or --accept-forge to take Forge's version and overwrite yours.\nWith --keep-user, Forge keeps the files you already had and manages them from then on.",
		);
	});

	it.each([
		{
			name: "stuck only",
			refusals: [
				{
					path: "broken.txt",
					reason: "managed-file-modified",
					operation: "write",
					resolvedBy: [],
				},
			],
			guidance:
				"Neither flag resolves broken.txt, so move it out of the way first.",
		},
		{
			name: "stuck with a resolvable write",
			refusals: [
				{
					path: "broken.txt",
					reason: "managed-file-modified",
					operation: "write",
					resolvedBy: [],
				},
				{
					path: "user.txt",
					reason: "unmanaged-file-exists",
					operation: "write",
					resolvedBy: ["user", "forge"],
				},
			],
			guidance:
				"Neither flag resolves broken.txt, so move it out of the way first, then run again with --keep-user or --accept-forge.\nWith --keep-user, Forge keeps the files you already had and manages them from then on.",
		},
		{
			name: "no shared flag",
			refusals: [
				{
					path: "user.txt",
					reason: "unmanaged-file-exists",
					operation: "write",
					resolvedBy: ["user"],
				},
				{
					path: "old.txt",
					reason: "managed-file-modified",
					operation: "removal",
					resolvedBy: ["forge"],
				},
			],
			guidance:
				"Neither flag resolves user.txt and old.txt, so move them out of the way first.",
		},
	] satisfies ReadonlyArray<{
		name: string;
		refusals: ReadonlyArray<ApplyRefusal>;
		guidance: string;
	}>)("formats $name from the resolution sets", ({ refusals, guidance }) => {
		const refused = new ApplyRefused({
			path: "managed files",
			message: "Refused.",
			preflight: {
				refusals,
				conflicts: [],
				hasConflicts: false,
				hasManagedRefusals: true,
				hasManagedRemovals: false,
				hasUnmanagedRefusals: false,
				hasUnmanagedRemovals: false,
			},
		});

		expect(refusalWithGuidance(refused)).toBe(`Refused.\n${guidance}`);
	});
});
