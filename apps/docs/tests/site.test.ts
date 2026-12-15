import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { chromium, type Page } from "playwright-core";
import { listen, verifyExamples } from "../src/registry.ts";
import { staticServer } from "../src/server.ts";
import { verifyBuilder } from "../src/verify-builder.ts";

const routes = [
	"/",
	"/getting-started/",
	"/commands/",
	"/configuration/",
	"/catalog/",
	"/builder/",
	"/recipes/",
	"/404.html",
];

function forge(...args: string[]) {
	return stripVTControlCharacters(
		execFileSync(
			process.execPath,
			["../../packages/cli/dist/index.mjs", ...args],
			{ encoding: "utf8" },
		),
	);
}

async function crawl(page: Page, origin: string) {
	const links = new Set<string>();
	const anchors = new Map<string, Set<string>>();
	for (const path of routes) {
		const response = await page.goto(origin + path);
		assert.equal(response?.status(), 200, path);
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
	assert.equal(page.url(), `${origin}/`);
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

async function verifyMapping(page: Page) {
	const example = page.locator("#init-mapping pre code");
	const [mapping, command] = await example.allTextContents();
	assert(mapping && command);
	assert.equal(command, "forge init --config mapping.json --dry-run");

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
			[
				resolve("../../packages/cli/dist/index.mjs"),
				...command.split(" ").slice(1),
				"--json",
			],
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

async function verifyReference(page: Page, origin: string) {
	await page.goto(`${origin}/commands/`);
	await verifyMapping(page);
	const help = forge("--help");
	const commands = Array.from(
		help.matchAll(/forge \[?(\w+)\]?(?: [<[][\w-]+[>\]])?\s{3,}/g),
		(match) => match[1],
	);

	assert(commands.length);

	for (const command of ["global", ...commands]) {
		assert(command);
		const output = command === "global" ? help : forge(command, "--help");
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

		const section = page.locator(`main section[id="${command}"]`);
		assert.equal(await section.count(), 1, command);
		assert.deepEqual(
			await section.locator("dt").allTextContents(),
			flags,
			command,
		);
	}

	await page.goto(`${origin}/configuration/`);
	const properties = record(record(JSON.parse(forge("schema"))).properties);
	const fields = await page.locator("main section").evaluateAll((sections) =>
		sections.map((section) => ({
			name: section.querySelector("h2")?.textContent,
			choices: Array.from(
				section.querySelectorAll("li"),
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
	const entries = record(JSON.parse(forge("list", "--json"))).entries;
	assert(Array.isArray(entries));
	const rows = await page
		.locator("main section p:first-of-type")
		.allInnerTexts();

	assert.deepEqual(
		rows,
		entries.map((entry) => {
			const { id, kind, available } = record(entry);
			return `${id} · ${kind} · ${available ? "Available" : "Announced"}`;
		}),
	);

	await page.goto(`${origin}/builder/`);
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

async function navigate(page: Page, origin: string, width: number) {
	await page.setViewportSize({ width, height: 820 });

	for (const path of routes) {
		await page.goto(origin + path);
		const overflow = await page.evaluate(async () => {
			await document.fonts.ready;
			return Array.from(document.querySelectorAll("html,body,body *"))
				.filter(
					(element) =>
						element.clientWidth &&
						element.scrollWidth > element.clientWidth + 1 &&
						!element.closest("pre"),
				)
				.map((element) => element.tagName);
		});

		assert.deepEqual(overflow, [], `${path} at ${width}px`);
	}

	await page.goto(`${origin}/`);
	await page.keyboard.press("/");
	const search = page.getByRole("searchbox");
	assert(await search.evaluate((input) => input === document.activeElement));

	await page.keyboard.type("update --check");
	await page.keyboard.press("Tab");
	const result = page.locator(":focus");
	assert.match(await result.innerText(), /forge update --check/);
	assert(
		await result.evaluate(
			(link) =>
				link.matches(":focus-visible") &&
				parseFloat(getComputedStyle(link).outlineWidth) > 0,
		),
	);

	await page.keyboard.press("Enter");
	await page.waitForURL(`${origin}/commands/#update-check`);
	const target = page.locator(":target");
	assert.match(await target.innerText(), /Exit Codes/);
	assert.deepEqual(await target.locator("dt").allTextContents(), [
		"0",
		"1",
		"2",
	]);

	assert(
		await target.evaluate(
			(element) =>
				element.getBoundingClientRect().top >=
				(document.querySelector("header")?.offsetHeight ?? 0),
		),
	);

	return target.locator("pre code").innerText();
}

test("the static site documents the packaged CLI", async (t) => {
	await using server = staticServer();
	const origin = await listen(server);

	const browser = await chromium.launch();
	t.after(() => browser.close());
	const page = await browser.newPage();
	page.setDefaultTimeout(5000);

	await t.test("direct loads, links and the static 404", () =>
		crawl(page, origin),
	);

	await t.test("commands, flags, configuration and availability", () =>
		verifyReference(page, origin),
	);

	for (const width of [375, 1280])
		await t.test(`keyboard search and layout at ${width}px`, async () => {
			const example = await navigate(page, origin, width);
			assert.match(example, / update --check$/);
		});

	await t.test(
		"verify builder exports, recipes, updates and conflict recovery via the local registry",
		async () => {
			await page.goto(`${origin}/getting-started/`);
			const label = await page.locator(".version").innerText();
			const version = label.match(/^v(\S+) Preview$/)?.[1];
			assert(version);
			assert(forge("--version").includes(`v${version}`));

			const create = await page.locator("#create pre code").innerText();
			const check = await page.locator("#check pre code").innerText();

			await page.goto(`${origin}/`);
			assert.equal(await page.locator("pre code").innerText(), create);
			await page.goto(`${origin}/commands/`);
			assert.equal(
				await page.locator("#update-check pre code").innerText(),
				check,
			);

			await verifyExamples(version, create, check, verifyBuilder);
		},
	);
});
