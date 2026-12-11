import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ForgeConfig } from "../src";
import { templates } from "../src/template";
import { plannedProject } from "./planner-harness";

const orpcConfig: ForgeConfig = {
	slug: "acme",
	rpc: "orpc",
	packageManager: "pnpm",
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("oRPC request host templates", () => {
	it.each(["react-router", "tanstack-start"] satisfies ReadonlyArray<
		ForgeConfig["web"]
	>)("renders no standalone client template for %s", async (web) => {
		const rendered: Array<string> = [];
		const render = templates.render;
		const renderLoose = templates.renderLoose;

		vi.spyOn(templates, "render").mockImplementation((recipe, values) => {
			rendered.push(recipe.path);
			return render(recipe, values);
		});

		vi.spyOn(templates, "renderLoose").mockImplementation((recipe, values) => {
			rendered.push(recipe.path);
			return renderLoose(recipe, values);
		});

		await plannedProject({ ...orpcConfig, backend: "self", web });
		expect(rendered).toContain("api/orpc/web/react.tsx");
		expect(rendered).not.toContain("api/orpc/web/client.ts");
	});
});

async function sourceFiles(directory: string): Promise<Array<string>> {
	const entries = await readdir(directory, { withFileTypes: true });
	const nested = await Promise.all(
		entries.map((entry) =>
			entry.isDirectory()
				? sourceFiles(join(directory, entry.name))
				: [join(directory, entry.name)],
		),
	);

	return nested.flat();
}

describe("generator source", () => {
	it("defines headersFromRequest once", async () => {
		const files = [
			...(await sourceFiles(join(import.meta.dirname, "../src"))),
			...(await sourceFiles(join(import.meta.dirname, "../templates"))),
		];

		const definitions = await Promise.all(
			files.map(async (file) => {
				const content = await readFile(file, "utf8");
				return content.includes("function headersFromRequest") ? [file] : [];
			}),
		);

		expect(definitions.flat()).toHaveLength(1);
	});

	it("indents templates with spaces, as the generated formatter expects", async () => {
		const templatesRoot = join(import.meta.dirname, "../templates");
		const files = await sourceFiles(templatesRoot);

		const tabbed = await Promise.all(
			files.map(async (file) => {
				const content = await readFile(file, "utf8");
				return /^\t/m.test(content) ? [relative(templatesRoot, file)] : [];
			}),
		);

		expect(tabbed.flat()).toEqual([]);
	});
});
