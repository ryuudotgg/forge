import type { ApplyPreview } from "@ryuugg/core";
import { describe, expect, it } from "vitest";
import { previewExitStatus, previewLines } from "../src/commands/lifecycle";

const declinedOnly: ApplyPreview = {
	written: [],
	removed: [],
	moved: [],
	result: {
		released: [],
		retained: [],
		dropped: [],
		declined: [
			{
				path: "apps/web/next.config.ts",
				diff: "",
				added: 1,
				removed: 1,
				diffPath: undefined,
			},
		],
	},
};

describe("update preview", () => {
	it("counts a declined change as pending for --check", () => {
		expect(previewExitStatus(declinedOnly, "check")).toBe(2);
		expect(previewExitStatus(declinedOnly, "preview")).toBe(0);

		const lines = previewLines(["update"], declinedOnly, "check");
		expect(lines).not.toContain("This project is up to date.");
		expect(lines).toContain(
			"Run forge update to save Forge's change as a diff.",
		);
	});
});
