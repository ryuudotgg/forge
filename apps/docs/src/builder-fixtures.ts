import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright-core";

export const run = promisify(execFile);
export const switches = ["--no-git", "--no-install", "--json"];

export async function generate(
	root: string,
	env: NodeJS.ProcessEnv,
	bytes: Buffer,
	name: string,
) {
	const cwd = await mkdtemp(join(root, "import-"));
	await writeFile(join(cwd, "forge.json"), bytes);
	await run(
		process.execPath,
		[
			join(root, "package/dist/index.mjs"),
			"create",
			"--config",
			"forge.json",
			...switches,
		],
		{ cwd, env, timeout: 30000 },
	);

	return join(cwd, name);
}

export function builderState(page: Page) {
	return page.evaluate(() => ({
		controls: Array.from(
			document.querySelectorAll<HTMLInputElement>(
				"#builder input,#builder select",
			),
			(node) => [node.name, node.value, node.checked, node.disabled],
		),
		command: document.querySelector("#export code")?.textContent,
		json: document.querySelector("#export details pre")?.textContent,
		disabled: document.querySelectorAll("#export button:disabled").length,
	}));
}
