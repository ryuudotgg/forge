import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { chromium, type Page } from "playwright-core";
import { listen } from "./registry.ts";
import { staticServer } from "./server.ts";

const routes = [
	"/",
	"/getting-started/",
	"/commands/",
	"/configuration/",
	"/catalog/",
	"/builder/",
	"/recipes/",
	"/existing-projects/",
	"/file-ownership/",
	"/updates/",
	"/404.html",
];

function forge(bin: string, ...args: string[]) {
	return stripVTControlCharacters(
		execFileSync(process.execPath, [bin, ...args], { encoding: "utf8" }),
	);
}

async function crawl(page: Page, origin: string, label: string) {
	const links = new Set<string>();
	const anchors = new Map<string, Set<string>>();

	const index = await page.request.get(`${origin}/llms.txt`);
	const full = await page.request.get(`${origin}/llms-full.txt`);
	assert(index.ok() && full.ok());
	const summary = await index.text();
	const all = await full.text();
	for (const path of routes) {
		const response = await page.goto(origin + path);
		assert.equal(response?.status(), 200, path);
		assert.equal(await page.locator(".version").innerText(), label);

		if (path !== "/404.html") {
			const markdown = await page.request.get(
				`${origin}/llms.mdx${path}content.md`,
			);

			assert.equal(markdown.status(), 200, path);
			assert(summary.includes(`/llms.mdx${path}content.md)`), path);
			const text = await markdown.text();
			assert(all.includes(text.trim()), path);
			assert(
				text.startsWith(`# ${await page.locator("h1").innerText()} (`),
				path,
			);

			assert.doesNotMatch(
				text,
				/@VERSION|<(Commands|ConfigKeys|Catalog|Recipe|StackBuilder) /,
			);
		}

		assert.equal(
			await page.locator(".preview").count(),
			label.endsWith(" Preview") ? 1 : 0,
		);

		const targets = await page.evaluate(() => ({
			ids: Array.from(
				document.querySelectorAll("[id]"),
				(element) => element.id,
			),
			urls: Array.from(
				document.querySelectorAll("a,link,img,script"),
				(element) =>
					element.getAttribute("href") ?? element.getAttribute("src") ?? "",
			),
		}));

		anchors.set(path, new Set(targets.ids));
		for (const url of targets.urls) links.add(new URL(url, page.url()).href);
	}

	for (const url of links) {
		const target = new URL(url);
		if (target.origin !== origin) continue;

		const ids = anchors.get(target.pathname);
		if (!ids) assert.equal((await page.request.get(url)).status(), 200, url);
		if (target.hash)
			assert(ids?.has(decodeURIComponent(target.hash.slice(1))), url);
	}

	assert.equal((await page.request.get(`${origin}/missing/`)).status(), 404);
	await page.getByRole("link", { name: "Back to Forge Docs" }).click();
	await page.waitForURL(`${origin}/`);
}

function record(value: unknown): Record<string, unknown> {
	assert(value && typeof value === "object" && !Array.isArray(value));
	return Object.fromEntries(Object.entries(value));
}

function options(value: unknown, enabled: boolean): string[] {
	const field = record(value);
	if (field.items) return options(field.items, enabled);
	if (Array.isArray(field.anyOf))
		return field.anyOf.flatMap((option) => options(option, enabled));

	if (!Array.isArray(field.enum)) return [];

	const allowed = new Set<unknown>(field.enum);
	for (const group of Array.isArray(field.allOf) ? field.allOf : []) {
		const subset = record(group).enum;
		assert(Array.isArray(subset));

		for (const choice of allowed)
			if (!subset.includes(choice)) allowed.delete(choice);
	}

	return field.enum.map((choice) =>
		enabled && allowed.has(choice) ? choice : `${choice} (announced)`,
	);
}

async function verifyMapping(page: Page, bin: string, version: string) {
	const mapping = await page
		.locator("#write-the-mapping ~ figure pre code")
		.first()
		.textContent();

	const command = await page
		.locator("#preview-and-record ~ figure pre code")
		.first()
		.textContent();

	assert(mapping && command);
	assert.equal(
		command,
		`pnpm dlx @ryuugg/forge@${version} init --config mapping.json --dry-run`,
	);

	const cwd = await mkdtemp(join(tmpdir(), "forge-docs-init-"));
	try {
		await writeFile(join(cwd, "mapping.json"), mapping);
		await writeFile(
			join(cwd, "package.json"),
			JSON.stringify({
				name: "@sample/long-project-name",
				packageManager: "pnpm@10.0.0",
			}),
		);

		await writeFile(
			join(cwd, "pnpm-workspace.yaml"),
			"packages: ['clients/*', 'services/*']\n",
		);

		for (const [path, dependency] of [
			["clients/site", "next"],
			["services/api", "hono"],
		] satisfies [string, string][]) {
			await mkdir(join(cwd, path), { recursive: true });
			await writeFile(
				join(cwd, path, "package.json"),
				JSON.stringify({
					name: path.replace("/", "-"),
					dependencies: { [dependency]: "*" },
				}),
			);
		}

		const output = execFileSync(
			process.execPath,
			[resolve(bin), ...command.split(" ").slice(3), "--json"],
			{ cwd, encoding: "utf8" },
		);

		const result = record(JSON.parse(output));
		assert.equal(result.status, "preview");
		assert.deepEqual(result.written, [
			".forge/lock.json",
			".forge/manifest.json",
		]);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
}

async function verifyReference(
	page: Page,
	origin: string,
	bin: string,
	version: string,
) {
	await page.goto(`${origin}/existing-projects/`);
	await verifyMapping(page, bin, version);
	await page.goto(`${origin}/commands/`);
	const help = forge(bin, "--help");
	const commands = Array.from(
		help.matchAll(/forge \[?(\w+)\]?(?: [<[][\w-]+[>\]])?\s{3,}/g),
		(match) => match[1],
	);

	assert(commands.length);

	for (const command of ["global", ...commands]) {
		assert(command);
		const output = command === "global" ? help : forge(bin, command, "--help");
		const title =
			command === "global"
				? "Global"
				: `forge ${command === "create" ? "[create]" : command}`;

		const group =
			output.split(`${title} options`)[1]?.split(/\n[│\s]*\n/)[0] ?? "";

		const flags = Array.from(
			group.matchAll(/(?:-\w, )?--[\w-]+(?: <value>)?(?: \(soon\))?(?= {2,})/g),
			(match) => match[0],
		);

		const section = page.locator(`main h2[id="${command}"]`);
		assert.equal(await section.count(), 1, command);
		assert.deepEqual(
			await section.evaluate((heading) => {
				const following = heading.nextElementSibling;
				const table = following?.matches("p")
					? following.nextElementSibling
					: following;

				return Array.from(
					table?.querySelectorAll("tbody td:first-child") ?? [],
					(cell) => cell.textContent,
				);
			}),
			flags,
			command,
		);
	}

	await page.goto(`${origin}/configuration/`);
	const properties = record(
		record(JSON.parse(forge(bin, "schema"))).properties,
	);

	const fields = await page.locator("main h2").evaluateAll((sections) =>
		sections.map((section) => ({
			name: section.id,
			choices: Array.from(
				section.nextElementSibling?.nextElementSibling?.querySelectorAll(
					"li",
				) ?? [],
				(item) => item.textContent,
			),
		})),
	);

	const platformChoices = options(properties.platforms, true);
	for (const [key, property] of Object.entries(properties)) {
		const expected = options(
			property,
			!platformChoices.includes(`${key} (announced)`),
		);

		assert.deepEqual(
			fields.find((field) => field.name === key)?.choices,
			expected,
			key,
		);

		const items = record(property).items;
		if (!items || !record(items).properties) continue;

		for (const [name, child] of Object.entries(
			record(record(items).properties),
		)) {
			const path = `${key}[].${name}`;
			assert.deepEqual(
				fields.find((field) => field.name === path)?.choices,
				options(child, true),
				path,
			);
		}
	}

	await page.goto(`${origin}/catalog/`);
	const entries = record(JSON.parse(forge(bin, "list", "--json"))).entries;
	assert(Array.isArray(entries));
	const rows = await page.locator("main h3 + p").allInnerTexts();

	assert.deepEqual(
		rows.sort(),
		entries
			.map((entry) => {
				const { id, kind, available } = record(entry);
				return `${id} · ${kind} · ${available ? "Available" : "Announced"}`;
			})
			.sort(),
	);

	await page.goto(`${origin}/builder/`);
	await page.locator("#builder[data-ready=true]").waitFor();
	await page.getByRole("button", { name: "Add web app" }).click();
	const unavailable = new Set(
		entries
			.filter((entry) => !record(entry).available)
			.map((entry) => record(entry).id),
	);

	for (const [key, property] of Object.entries(properties)) {
		if (["runtime", "desktop"].includes(key)) continue;

		const expected = options(property, true).filter(
			(value) => !value.endsWith(" (announced)") && !unavailable.has(value),
		);

		if (!expected.length) continue;

		const actual = await page
			.locator(`#builder [name="${key}"] option,#builder input[name="${key}"]`)
			.evaluateAll((nodes) =>
				nodes.map((node) => node.getAttribute("value")).filter(Boolean),
			);

		assert.deepEqual(actual, expected, key);
	}

	assert.deepEqual(
		await page
			.locator("#secondary option")
			.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("value"))),
		options(properties.web, true),
	);
}

async function navigate(
	page: Page,
	origin: string,
	width: number,
	preview: boolean,
) {
	await page.setViewportSize({ width, height: 820 });

	for (const path of routes) {
		await page.goto(origin + path);
		if (preview) assert(await page.locator(".preview").isVisible(), path);

		const overflow = await page.evaluate(async () => {
			await document.fonts.ready;
			return Array.from(
				document.querySelectorAll("html,body,main,article,.prose,.prose *"),
			)
				.filter(
					(element) =>
						element.clientWidth &&
						element.scrollWidth > element.clientWidth + 1 &&
						!element.closest("pre, .sr-only") &&
						!["auto", "scroll"].includes(getComputedStyle(element).overflowX),
				)
				.map((element) => element.outerHTML.slice(0, 120));
		});

		assert.deepEqual(overflow, [], `${path} at ${width}px`);
	}

	await page.goto(`${origin}/`);
	await page.locator("body[data-search-ready=true]").waitFor();
	await page.keyboard.press("Tab");
	await page
		.getByRole("link", { name: "Skip to content" })
		.and(page.locator(":focus"))
		.waitFor();

	await page.keyboard.press("Enter");
	await page.locator("#nd-page:focus").waitFor();

	await page.keyboard.press("/");
	const search = page.getByRole("combobox", { name: "Search" });
	await search.and(page.locator(":focus")).waitFor();

	await page.keyboard.type("update --check");
	const results = page.getByRole("option");
	const result = results.filter({ hasText: "forge update --check" }).first();
	await result.waitFor();

	for (
		let index = 0;
		index < (await results.count()) &&
		(await result.getAttribute("aria-selected")) !== "true";
		index++
	)
		await page.keyboard.press("ArrowDown");

	assert.equal(await result.getAttribute("aria-selected"), "true");
	await page.keyboard.press("Enter");
	await page.waitForURL(`${origin}/commands/#update-check`);
	const target = page.locator("h2#update-check");
	assert.match(await target.innerText(), /forge update --check/);
	assert.deepEqual(
		await page
			.locator("#update-check ~ div tbody td:first-child")
			.allTextContents(),
		["0", "1", "2"],
	);

	await page.waitForFunction(() => {
		const top = document
			.querySelector("#update-check")
			?.getBoundingClientRect().top;

		return (
			top !== undefined &&
			top >= (document.querySelector("header")?.offsetHeight ?? 0) &&
			top < innerHeight
		);
	});

	return page.locator("#update-check ~ figure pre code").first().innerText();
}

export async function verifySite(output: string, bin: string, preview = false) {
	const version = forge(bin, "--version")
		.trim()
		.match(/^We're on Forge v(\d+\.\d+\.\d+)$/)?.[1];

	assert(version);

	await using server = staticServer(output);
	const origin = await listen(server);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		page.setDefaultTimeout(5000);
		await crawl(page, origin, `v${version}${preview ? " Preview" : ""}`);
		await verifyReference(page, origin, bin, version);

		await page.goto(`${origin}/getting-started/`);
		const create = await page
			.locator("#create ~ figure pre code")
			.first()
			.innerText();

		const check = await page
			.locator("#check ~ figure pre code")
			.first()
			.innerText();

		const prefix = `pnpm dlx @ryuugg/forge@${version}`;
		assert.equal(
			create,
			`${prefix} create --name demo --yes --no-install --no-git`,
		);

		assert.equal(check, `${prefix} update --check`);

		await page.goto(`${origin}/`);
		assert.equal(await page.locator("pre code").innerText(), create);

		for (const width of [375, 1280])
			assert.equal(await navigate(page, origin, width, preview), check);

		return version;
	} finally {
		await browser.close();
	}
}
