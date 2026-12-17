import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { equalProjects } from "../../../tests/scenarios/src/byte-identity.ts";

export async function verifyPublic(
	origin: string,
	version: string,
	bin: string,
	output: string,
) {
	for (const path of [
		"/",
		"/builder/",
		"/recipes/",
		"/site.css",
		"/missing/",
	]) {
		const response = await fetch(origin + path, {
			redirect: "manual",
			signal: AbortSignal.timeout(30000),
		});

		assert.equal(response.status, path === "/missing/" ? 404 : 200, path);
		const text = await response.text();
		if (path === "/site.css")
			assert.match(response.headers.get("content-type") ?? "", /^text\/css/);
		else if (response.ok) {
			assert(text.includes(`<span class="version">v${version}</span>`), path);
			assert(!text.includes('class="preview"'), path);
		}
	}

	const browser = await chromium.launch();
	const root = await mkdtemp(join(tmpdir(), "forge-public-"));
	try {
		const page = await browser.newPage();
		const pageResponse = await page.goto(`${origin}/recipes/#studio`);
		assert(pageResponse);
		assert.deepEqual(
			await pageResponse.body(),
			await readFile(join(output, "recipes/index.html")),
		);

		const section = page.locator("#studio");
		const json = await section.locator("pre code").first().innerText();
		const studio = JSON.parse(json);
		assert.equal(studio.name, "studio");

		await section
			.getByRole("link", { name: "Customize in Stack Builder" })
			.click();

		assert.equal(page.url(), `${origin}/builder/?recipe=studio`);
		const download = page.waitForEvent("download");
		await page.locator("#download").click();
		const exported = await readFile(await (await download).path(), "utf8");
		assert.deepEqual(JSON.parse(exported), studio);

		async function generate(dir: string, config: string) {
			const cwd = join(root, dir);
			await mkdir(cwd);
			await writeFile(join(cwd, "forge.json"), config);
			execFileSync(
				process.execPath,
				[
					resolve(bin),
					"create",
					"--config",
					"forge.json",
					"--no-install",
					"--no-git",
					"--json",
				],
				{ cwd, timeout: 30000 },
			);

			const project = join(cwd, "studio");
			const manifest = JSON.parse(
				await readFile(join(project, ".forge/manifest.json"), "utf8"),
			);

			assert.equal(manifest.cliVersion, version);
			assert.equal(manifest.config.name, "studio");
			return project;
		}

		await equalProjects(
			await generate("recipe", json),
			await generate("builder", exported),
		);
	} finally {
		await browser.close();
		await rm(root, { recursive: true, force: true });
	}
}
