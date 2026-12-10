import { readFileSync } from "node:fs";
import { runtimes } from "@ryuugg/core";
import { describe, expect, it } from "vitest";

const manifest: unknown = JSON.parse(
	readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

describe("published manifest", () => {
	it("leaves platforms to the runtime check", () => {
		expect(manifest).not.toHaveProperty("os");
	});

	it("requires the Node.js major the runtime check enforces", () => {
		expect(manifest).toHaveProperty(
			"engines.node",
			`>=${runtimes.node.minimumMajor}`,
		);
	});
});
