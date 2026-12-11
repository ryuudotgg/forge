import type { ApplyPreview } from "@ryuugg/core";
import { describe, expect, it } from "vitest";
import { previewExitStatus, previewLines } from "../src/commands/lifecycle";

const noFileChanges: ApplyPreview = {
	written: [],
	removed: [],
	moved: [],
	result: {
		released: [],
		retained: [],
		dropped: [],
		declined: [],
		mergedByLine: [],
		written: [],
		removed: [],
		moved: [],
	},
};

const declinedOnly: ApplyPreview = {
	...noFileChanges,
	result: {
		...noFileChanges.result,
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

const releasedOnly: ApplyPreview = {
	...noFileChanges,
	result: {
		...noFileChanges.result,
		released: [
			{ paths: ["apps/web/app/page.tsx"], heldBy: ["apps/web/app/page.tsx"] },
		],
	},
};

describe("update preview", () => {
	it.each([
		{ name: "a declined change", preview: declinedOnly },
		{ name: "a released file", preview: releasedOnly },
	])("counts $name as pending for --check", ({ preview }) => {
		expect(previewExitStatus(preview, "check")).toBe(2);
		expect(previewExitStatus(preview, "preview")).toBe(0);

		const lines = previewLines(["update"], preview, "check");
		expect(lines).not.toContain("This project is up to date.");
		expect(lines).toContain("Run forge update to record this.");
	});
});
