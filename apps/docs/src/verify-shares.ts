import assert from "node:assert/strict";
import type { Browser, Page, Request } from "playwright-core";
import { equalProjects } from "../../../tests/scenarios/src/byte-identity.ts";
import { builderState, generate } from "./builder-fixtures.ts";
import { type Preset, recipes } from "./recipes.ts";

export async function verifyShares(
	browser: Browser,
	origin: string,
	root: string,
	env: NodeJS.ProcessEnv,
) {
	const base = `${origin}/builder/`;
	const page = await browser.newPage({ viewport: { width: 375, height: 820 } });
	page.setDefaultTimeout(5000);
	const copies: string[] = [];
	async function observeClipboard(page: Page) {
		await page.exposeFunction("copyLink", (url: string) => copies.push(url));
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", {
				value: { writeText: "copyLink" in window && window.copyLink },
				configurable: true,
			});
		});
	}

	await observeClipboard(page);
	const share = page.getByRole("button", { name: "Share Stack Link" });
	const requests: string[] = [];
	const track = (request: Request) =>
		requests.push(`${request.method()} ${request.url()}`);

	async function roundTrip(
		identity: { name: string; slug?: string; path?: string; webName?: string },
		appNames: string[],
		choices: Record<string, unknown>,
	) {
		const original = await page.locator("#export details pre").textContent();
		assert(original);
		assert.equal(copies.length, 0);
		assert(await page.locator("#share-info").isVisible());
		assert.match(
			await page.locator("#share-info").innerText(),
			/project, recipe and app names, the slug and the path/,
		);

		await share.press("Enter");
		await page.getByText("Stack link copied.").waitFor();
		assert(await share.evaluate((node) => node.matches(":focus-visible")));
		assert.equal(requests.length, 0, requests.join(", "));
		assert.equal(copies.length, 1);

		const link = copies.pop();
		assert(link);
		assert(link.startsWith(`${base}#v1=`));
		const payload = new URL(link).hash.slice(4);
		assert.match(payload, /^[\w-]+$/);
		assert.deepEqual(
			JSON.parse(Buffer.from(payload, "base64url").toString()),
			choices,
		);

		const recipient = await browser.newPage();
		recipient.setDefaultTimeout(5000);
		await observeClipboard(recipient);
		recipient.on("request", track);

		await recipient.goto(link);
		await recipient.locator("#builder[data-ready=true]").waitFor();
		assert.equal(recipient.url(), base);

		for (const request of requests) {
			const asset = request.slice(`GET ${origin}`.length);
			assert(request.startsWith(`GET ${origin}/`), request);
			assert(
				asset === "/builder/" ||
					/^\/_next\/static\/(?:chunks|media)\/[\w.-]+\.(?:css|js|woff2)$/.test(
						asset,
					),
				request,
			);
		}

		requests.length = 0;
		const field = (name: string) =>
			recipient.locator(`#builder [name="${name}"]`);

		assert.equal(await field("name").inputValue(), "my-app");

		for (const key of ["slug", "path", "webName"])
			assert.equal(await field(key).inputValue(), "");

		for (const [index, name] of appNames.entries()) {
			const app = field("appName").nth(index);
			assert.equal(await app.inputValue(), `app-${index + 1}`);
			await app.fill(name);
		}

		for (const [key, value] of Object.entries(identity))
			await field(key).fill(value);

		const restored = await recipient
			.locator("#export details pre")
			.textContent();

		assert(restored);
		assert.deepEqual(JSON.parse(restored), JSON.parse(original));
		assert.equal(copies.length, 0);
		assert.equal(requests.length, 0, requests.join(", "));

		recipient.off("request", track);
		await recipient.locator('a[href="/getting-started/"]').first().click();
		await recipient.locator("#create").waitFor();

		await recipient.goBack();
		await recipient.locator("#builder[data-ready=true]").waitFor();
		assert.equal(recipient.url(), base);
		await recipient.close();

		const path = identity.path ?? identity.name;
		const [left, right] = await Promise.all([
			generate(root, env, Buffer.from(original), path),
			generate(root, env, Buffer.from(restored), path),
		]);

		await equalProjects(left, right);
	}

	for (const { config } of recipes) {
		const { name, webApps, ...choices }: Preset = config;
		await page.goto(`${base}?recipe=${name}`);
		await page.locator("#builder[data-ready=true]").waitFor();
		page.on("request", track);
		await roundTrip({ name }, webApps?.map((app) => app.name) ?? [], {
			...choices,
			...(webApps && {
				webApps: webApps.map(({ framework, client }) => ({
					framework,
					client,
				})),
			}),
		});

		page.off("request", track);
	}

	await page.goto(base);
	await page.locator("#builder[data-ready=true]").waitFor();
	page.on("request", track);
	const identity = {
		name: "Private project",
		slug: "private-slug",
		path: "private-folder",
		webName: "private-site",
	};

	const choices = {
		platforms: ["mobile", "web"],
		web: "tanstack-router",
		backend: "hono",
		addons: ["vitest", "github-ci"],
		authMethods: ["google", "email-password"],
		webApps: [
			{ framework: "nextjs", port: 4020, client: false },
			{ framework: "react-router", port: 4010, client: true },
		],
	};

	const names = ["private-shop", "private-admin"];
	const config = {
		...identity,
		...choices,
		webApps: choices.webApps.map((app, index) => ({
			...app,
			name: names[index],
		})),
	};

	await page.locator("#config-file").setInputFiles({
		name: "private.json",
		mimeType: "application/json",
		buffer: Buffer.from(JSON.stringify(config)),
	});

	await page.getByText("Configuration imported.").waitFor();
	await roundTrip(identity, names, choices);

	await page.locator("#config-file").setInputFiles({
		name: "large.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify({
				name: "large",
				webApps: Array.from({ length: 300 }, (_, index) => ({
					name: `site-${index}`,
					framework: "nextjs",
				})),
			}),
		),
	});

	await page.locator("#secondary fieldset").nth(299).waitFor();
	await share.click();
	assert.match(await page.locator("#share-status").innerText(), /8 KiB/);
	assert.equal(copies.length, 0);

	await page.locator("#reset-stack").click();
	await page.locator("#empty-apps").check();
	await page.evaluate(() =>
		Object.defineProperty(navigator, "clipboard", {
			value: {
				writeText: () =>
					Promise.reject(new DOMException("Denied", "NotAllowedError")),
			},
		}),
	);

	await share.click();
	assert.match(
		await page.locator("#share-status").innerText(),
		/Copy the selected link/,
	);

	const manual = page.getByRole("textbox", { name: "Stack link" });
	const link = await manual.inputValue();
	assert.equal(
		await page.evaluate(() => window.getSelection()?.toString()),
		link,
	);

	assert.deepEqual(
		JSON.parse(
			Buffer.from(new URL(link).hash.slice(4), "base64url").toString(),
		),
		{ packageManager: "pnpm", web: "nextjs", webApps: [] },
	);

	assert(
		await page
			.locator("#export")
			.evaluate((panel) => panel.scrollWidth <= panel.clientWidth),
	);

	await page.locator('[name="name"]').fill("");
	assert(await share.isDisabled());
	assert(await manual.isHidden());
	assert.equal(requests.length, 0, requests.join(", "));

	await page.close();
	await verifyInvalidLinks(browser, base);
}

async function verifyInvalidLinks(browser: Browser, base: string) {
	const invalid = await browser.newPage();
	invalid.setDefaultTimeout(5000);
	await invalid.goto(base);
	await invalid.locator("#builder[data-ready=true]").waitFor();
	const before = await builderState(invalid);

	const html = '<img src=x onerror="alert(1)">';
	const encode = (text: string) =>
		`#v1=${Buffer.from(text).toString("base64url")}`;

	const valid = JSON.stringify({ web: "react-router" });
	for (const hash of [
		"#v1=!!",
		encode("{"),
		encode(valid).replace("#v1=", "#v2="),
		encode(valid.padEnd(6144)),
		...[
			{ name: html },
			{ path: "local" },
			{ slug: "private" },
			{ webName: "personal" },
			{ [html]: "secret" },
			{ web: html },
			{ backend: "self", web: "tanstack-router" },
			{ webApps: [{ framework: "nextjs", name: "private" }] },
			{ webApps: [{ framework: "nextjs", token: "secret" }] },
			{ webApps: [{ framework: "nextjs", port: 65536 }] },
			{ webApps: [{ framework: "nextjs", client: "true" }] },
		].map((bad) => encode(JSON.stringify(bad))),
	]) {
		await invalid.goto("about:blank");
		await invalid.goto(base + hash);
		await invalid.locator("#builder[data-ready=true]").waitFor();
		assert.equal(
			await invalid.locator("#import-status").innerText(),
			"Cannot open this stack link. Ask for a new link.",
		);

		assert.deepEqual(await builderState(invalid), before);
	}

	for (const web of ["tanstack-router", "react-router"]) {
		await invalid.goto(base + encode(JSON.stringify({ web })));
		await invalid.waitForFunction(
			(value) =>
				document.querySelector<HTMLSelectElement>('[name="web"]')?.value ===
				value,
			web,
		);
	}

	await invalid.locator('[name="name"]').fill("");
	const edited = await builderState(invalid);

	await invalid.goto(`${base}#v1=!!`);
	await invalid.getByText(/Cannot open this stack link/).waitFor();
	assert.deepEqual(await builderState(invalid), edited);
	await invalid.close();
}
