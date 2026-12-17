import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import manifest from "../package.json" with { type: "json" };

const repo = resolve(import.meta.dirname, "..");

test("test:focus runs exact package tests against current workspace sources", (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "forge-focus-"));
	t.after(() => rmSync(cwd, { force: true, recursive: true }));

	function write(file: string, source: string) {
		mkdirSync(dirname(join(cwd, file)), { recursive: true });
		writeFileSync(join(cwd, file), source);
	}

	function focus(...files: string[]) {
		const result = spawnSync("pnpm", ["test:focus", ...files], {
			cwd,
			encoding: "utf8",
			timeout: 30_000,
		});
		if (result.error) throw result.error;

		return {
			output: stripVTControlCharacters(result.stdout + result.stderr),
			status: result.status,
		};
	}

	write(
		"package.json",
		JSON.stringify({
			type: "module",
			packageManager: manifest.packageManager,
			scripts: { "test:focus": manifest.scripts["test:focus"] },
		}),
	);
	write("pnpm-workspace.yaml", "verifyDepsBeforeRun: false\n");
	mkdirSync(join(cwd, "node_modules"));
	symlinkSync(
		join(repo, "node_modules/vitest"),
		join(cwd, "node_modules/vitest"),
		"junction",
	);
	for (const path of [
		"scripts/test-focus.mts",
		"packages/cli/vitest.config.ts",
		"packages/generators/vitest.config.ts",
	]) {
		mkdirSync(dirname(join(cwd, path)), { recursive: true });
		copyFileSync(join(repo, path), join(cwd, path));
	}

	const cli = "packages/cli/tests/input.test.ts";
	const generators = "packages/generators/tests/email.test.ts";
	const core = "packages/core/src/index.ts";
	write(core, 'export const value = "first";');
	write(
		"packages/generators/src/index.ts",
		'export { value } from "@ryuugg/core";',
	);
	write(
		cli,
		`
		import { dirname } from "node:path";
		import { expect, test } from "vitest";
		import { value } from "@ryuugg/generators";
		test("reads " + value, () => {
			expect(process.env.NO_COLOR).toBe("1");
			expect(process.env.TEST).toBe("true");
			expect(process.cwd()).toBe(dirname(import.meta.dirname));
		});
	`,
	);
	write(
		generators,
		`
		import { expect, test } from "vitest";
		import { value } from "@ryuugg/core";
		test("reads core", () => expect(value).toBeDefined());
	`,
	);
	write(
		"packages/cli/tests/nested/tests/input.test.ts",
		'throw new Error("unexpected match");',
	);

	const both = focus(cli, generators);
	assert.equal(both.status, 0, both.output);
	assert.match(both.output, /reads first/);
	assert.match(both.output, /module-mocks.*reads core/);

	write(core, 'export const value = "second";');
	const changed = focus(cli);
	assert.equal(changed.status, 0, changed.output);
	assert.match(changed.output, /reads second/);

	const failing = "packages/cli/tests/failing.test.ts";
	write(
		failing,
		`
		import { test } from "vitest";
		test("deliberate failure", () => { throw new Error("fixture failed"); });
	`,
	);
	const failed = focus(failing, generators);
	assert.equal(failed.status, 1, failed.output);
	assert.match(failed.output, /fixture failed/);
	assert.match(failed.output, /module-mocks.*reads core/);

	const missing = "packages/generators/tests/missing.test.ts";
	for (const { files, message } of [
		{ files: [], message: "Missing Test Path" },
		{ files: [cli, missing], message: `Test Not Found: ${missing}` },
		{ files: ["tests/input.test.ts"], message: "Unsupported Test Path" },
	]) {
		const invalid = focus(...files);
		assert.equal(invalid.status, 1, invalid.output);
		assert.ok(invalid.output.includes(message), invalid.output);
		assert.doesNotMatch(invalid.output, /reads second|unexpected match/);
	}
});
