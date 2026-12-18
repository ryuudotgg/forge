import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { equalProjects } from "../../../tests/scenarios/src/byte-identity.ts";
import { builderState, generate, run, switches } from "./builder-fixtures.ts";
import { recipes } from "./recipes.ts";
import { listen } from "./registry.ts";
import { staticServer } from "./server.ts";
import { verifyRecipes } from "./verify-recipes.ts";
import { verifyShares } from "./verify-shares.ts";

async function together(...tasks: Promise<unknown>[]) {
	const results = await Promise.allSettled(tasks);
	for (const result of results)
		if (result.status === "rejected") throw result.reason;
}

export async function verifyBuilder(
	version: string,
	root: string,
	env: NodeJS.ProcessEnv,
	output = "dist",
) {
	await using server = staticServer(output);
	const origin = await listen(server);
	const browser = await chromium.launch();
	try {
		const builder = await browser.newPage();
		const recipes = await browser.newPage();
		builder.setDefaultTimeout(5000);
		recipes.setDefaultTimeout(5000);

		await builder.goto(`${origin}/builder/`);
		await builder.locator("#builder[data-ready=true]").waitFor();
		await together(
			exercise(builder, version, root, env),
			verifyShares(browser, origin, root, env),
			verifyRecipes(recipes, origin, version, root, env),
		);
	} finally {
		await browser.close();
	}
}

async function verifyImports(page: Page, root: string, env: NodeJS.ProcessEnv) {
	const button = page.getByRole("button", { name: "Import forge.json" });
	const status = page.locator("#import-status");
	const field = (key: string) => page.locator(`#builder [name="${key}"]`);
	const json = page.locator("#export details pre");

	const url = page.url();
	const requests: string[] = [];
	page.on("request", (request) => requests.push(request.url()));

	async function choose() {
		const pending = page.waitForEvent("filechooser");
		await button.press("Enter");
		assert(await button.evaluate((node) => node.matches(":focus-visible")));
		return pending;
	}

	async function open(buffer: Buffer, name = "forge.json") {
		const chooser = await choose();
		await chooser.setFiles({ name, mimeType: "application/json", buffer });
		await page.waitForFunction(
			() =>
				!document.querySelector<HTMLInputElement>("#config-file")?.files
					?.length,
		);
	}

	async function exported() {
		const text = await json.textContent();
		assert(text, await page.locator("#issue").innerText());
		return JSON.parse(text);
	}

	const apps = [
		{ name: "shop", framework: "nextjs", client: false, port: 4010 },
		{ name: "admin", framework: "react-router" },
	];

	const ordered = {
		name: "ordered",
		platforms: ["mobile", "web"],
		web: "tanstack-router",
		webApps: apps,
		backend: "hono",
		addons: ["vitest", "github-ci"],
		authMethods: ["google", "email-password"],
		authPlugins: ["username", "admin"],
	};

	for (const config of [
		{ name: "solo" },
		{ name: "cache", web: "tanstack-router", addons: ["redis-cache"] },
		...recipes.map((recipe) => recipe.config),
		ordered,
	]) {
		const original = Buffer.from(JSON.stringify(config));
		await open(original);
		assert.equal(await status.innerText(), "Configuration imported.");
		assert.deepEqual(await exported(), config);

		const pending = page.waitForEvent("download");
		await page.locator("#download").click();
		const bytes = await readFile(await (await pending).path());
		assert.deepEqual(JSON.parse(bytes.toString()), config);

		const [left, right] = await Promise.all([
			generate(root, env, original, config.name),
			generate(root, env, bytes, config.name),
		]);

		await equalProjects(left, right);
	}

	await field("name").fill("edited");
	assert.deepEqual(await exported(), { ...ordered, name: "edited" });

	await field("appName").first().fill("store");
	await field("webApps[].framework").first().selectOption("tanstack-start");
	await field("port").first().fill("4555");
	await field("client").first().check();
	assert.deepEqual((await exported()).webApps, [
		{ name: "store", framework: "tanstack-start", port: 4555, client: true },
		apps[1],
	]);

	const additions = {
		authPlugins: "organization",
		authMethods: "apple",
		addons: "vscode",
	};

	for (const [key, value] of Object.entries(additions)) {
		const prior = await exported();
		await page.locator(`[name="${key}"][value="${value}"]`).check();
		assert.deepEqual((await exported())[key], [...prior[key], value]);
	}

	await page.getByLabel("Mobile", { exact: true }).uncheck();
	assert.deepEqual((await exported()).platforms, ["web"]);

	const before = await builderState(page);
	await (await choose()).setFiles([]);
	assert.deepEqual(await builderState(page), before);

	const secret = "private-value";
	const manifest = await readFile(join(root, "demo/.forge/manifest.json"));
	const valid = JSON.stringify({ name: secret });
	const rejected: [string, Buffer, string?][] = [
		["JSON", Buffer.from(valid.slice(0, -1))],
		["256 KiB", Buffer.from(valid.padEnd(256 * 1024 + 1))],
		["schemaVersion", manifest, "manifest.json"],
		[
			"addons",
			Buffer.from(
				JSON.stringify({
					name: secret,
					web: "nextjs",
					mobile: "expo",
					backend: "hono",
					addons: ["production-check"],
				}),
			),
		],
	];

	for (const [key, config] of Object.entries({
		unknown: { unknown: secret },
		runtime: { runtime: "Node.js" },
		gitInit: { gitInit: secret },
		installDeps: { installDeps: false },
		$schema: { $schema: secret },
		web: { web: secret },
		platforms: { platforms: ["mobile"], web: "nextjs" },
		addons: { addons: ["vitest", "vitest"] },
		"webApps[0].token": { webApps: [{ ...apps[0], token: secret }] },
		"webApps[0].client": { webApps: [{ ...apps[0], client: secret }] },
		"webApps[0].port": { webApps: [{ ...apps[0], port: 3000 }] },
		databaseProvider: { database: "sqlite", databaseProvider: "neon" },
		backend: { web: "tanstack-router", backend: "self" },
	}))
		rejected.push([
			key,
			Buffer.from(JSON.stringify({ name: secret, ...config })),
		]);

	for (const [key, bytes, name] of rejected) {
		await open(bytes, name);
		const message = await status.innerText();
		assert(message.includes(key), message);
		assert(!message.includes(secret));
		assert.deepEqual(await builderState(page), before);
	}

	await open(Buffer.from(valid.padEnd(256 * 1024)));
	assert.deepEqual(await exported(), { name: secret });
	await page.getByLabel("Mobile", { exact: true }).check();
	await field("mobile").selectOption("expo");
	assert.deepEqual(await exported(), {
		name: secret,
		platforms: ["web", "mobile"],
		mobile: "expo",
	});

	await field("web").selectOption("nextjs");
	assert.deepEqual(await exported(), {
		name: secret,
		web: "nextjs",
		mobile: "expo",
	});

	assert.match(
		await page.locator("#export pre code").innerText(),
		/--web nextjs/,
	);

	for (const [key, value] of Object.entries({
		packageManager: "pnpm",
		catalogs: "scoped",
		linter: "none",
		nativeStyleFramework: "none",
		backend: "hono",
		rpc: "orpc",
		database: "postgresql",
		orm: "prisma",
		databaseProvider: "neon",
		authentication: "better-auth",
		emailProvider: "smtp",
		style: "tailwind",
		uiLibrary: "radix",
	})) {
		await field(key).selectOption(value);
		assert.equal((await exported())[key], value);
	}

	for (const [key, value] of Object.entries({
		slug: "project",
		path: "local/project",
		webName: "site",
	})) {
		await field(key).fill(value);
		assert.equal((await exported())[key], value);
	}

	await open(
		Buffer.from(
			JSON.stringify({
				name: secret,
				webApps: [],
				addons: [],
				authPlugins: [],
			}),
		),
	);

	assert.deepEqual(await exported(), {
		name: secret,
		webApps: [],
		addons: [],
		authPlugins: [],
	});

	assert.deepEqual(requests, []);
	assert.equal(page.url(), url);
	assert.deepEqual(await page.context().storageState({ indexedDB: true }), {
		cookies: [],
		origins: [],
	});

	assert.equal(await page.evaluate(() => sessionStorage.length), 0);
}

async function exercise(
	page: Page,
	version: string,
	root: string,
	env: NodeJS.ProcessEnv,
) {
	const checks: Array<() => Promise<void>> = [];
	const prefix = `pnpm dlx @ryuugg/forge@${version} create`;
	const field = (key: string) => page.locator(`#builder [name="${key}"]`);
	const command = page.locator("#export pre code");

	const download = page.getByRole("button", { name: "Download forge.json" });
	const copy = page.locator("#export .terminal button");
	const reset = page.getByRole("button", { name: "Reset to defaults" });

	const defaults = await command.textContent();
	assert(defaults?.startsWith(`${prefix} --yes`));

	function enqueue(
		values: Record<string, unknown>,
		check: () => Promise<void>,
	) {
		checks.push(async () => {
			try {
				await check();
			} catch (cause) {
				throw new Error(`Builder Check Failed: ${JSON.stringify(values)}`, {
					cause,
				});
			}
		});
	}

	async function blocked(key: string) {
		assert(await copy.isDisabled());
		assert(await page.locator("#share").isDisabled());
		assert(await download.isDisabled());
		assert.equal(await command.textContent(), "");
		assert(
			await page
				.locator(
					`:is([name="${key}"],[name="${key}-group"])[aria-invalid=true]`,
				)
				.count(),
		);

		assert(await page.locator("#issue").innerText());
	}

	async function compare(
		expected: Record<string, unknown>,
		path: string,
		file = false,
	) {
		const text = await command.innerText();
		assert(text.startsWith(`${prefix} `), text);
		assert.equal(text === `${prefix} --config forge.json`, file, text);
		assert.equal(await page.locator("#save").isVisible(), file);

		const dir = await mkdtemp(join(root, "stack-"));
		const left = join(dir, "config");
		const right = join(dir, "command");
		await mkdir(left);
		await mkdir(right);

		const pending = page.waitForEvent("download");
		await download.click();
		const result = await pending;
		assert.equal(result.suggestedFilename(), "forge.json");

		const config = join(left, "forge.json");
		await result.saveAs(config);
		const bytes = await readFile(config);
		assert.deepEqual(JSON.parse(bytes.toString()), {
			packageManager: "pnpm",
			...expected,
		});

		if (file) await writeFile(join(right, "forge.json"), bytes);

		enqueue(expected, async () => {
			await together(
				run(
					process.execPath,
					[
						join(root, "package/dist/index.mjs"),
						"create",
						"--config",
						"forge.json",
						...switches,
					],
					{ cwd: left, env, timeout: 30000 },
				),
				run("sh", ["-c", `${text} ${switches.join(" ")}`], {
					cwd: right,
					env,
					timeout: 30000,
				}),
			);

			const manifest = JSON.parse(
				await readFile(join(right, path, ".forge/manifest.json"), "utf8"),
			);

			assert.equal(manifest.config.name, expected.name);
			assert.equal(manifest.cliVersion, version);
			await equalProjects(join(left, path), join(right, path));
		});
	}

	await field("name").focus();
	await page.keyboard.press("ControlOrMeta+a");
	const quoted = 'Ada\'s "app" $(echo changed) & $HOME';
	await page.keyboard.type(quoted);
	await page.keyboard.press("Tab");
	assert(
		await field("packageManager").evaluate((node) =>
			node.matches(":focus-visible"),
		),
	);

	const minimal = {
		backend: "none",
		rpc: "none",
		database: "none",
		orm: "none",
		authentication: "none",
		style: "none",
		linter: "none",
		emailProvider: "none",
	};

	for (const key of Object.keys(minimal)) await field(key).selectOption("none");
	await compare(
		{ name: quoted, web: "nextjs", ...minimal },
		"adas-app-echo-changed-home",
	);

	await reset.click();
	assert.equal(await command.textContent(), defaults);

	await page.locator('[data-default="addons"]').press("Space");
	await page.getByLabel("Local Services", { exact: true }).check();
	await blocked("addons");

	await page.getByLabel("Redis Cache", { exact: true }).check();
	await blocked("addons");
	await field("backend").selectOption("hono");
	await compare(
		{
			name: "my-app",
			web: "nextjs",
			backend: "hono",
			addons: ["local-services", "redis-cache"],
		},
		"my-app",
		true,
	);

	await reset.click();
	await page.locator('[data-default="addons"]').press("Space");
	await page.getByLabel("Docker API", { exact: true }).check();
	await blocked("addons");

	await field("web").selectOption("tanstack-router");
	await field("backend").selectOption("hono");
	await field("rpc").selectOption("none");
	await field("database").selectOption("none");
	await compare(
		{
			name: "my-app",
			web: "tanstack-router",
			backend: "hono",
			rpc: "none",
			database: "none",
			addons: ["docker-api"],
		},
		"my-app",
		true,
	);

	const cloudflare = page.getByLabel("Cloudflare API", { exact: true });
	const docker = page.getByLabel("Docker API", { exact: true });
	const railway = page.getByLabel("Railway API", { exact: true });
	const fly = page.getByLabel("Fly.io API", { exact: true });

	await railway.check();
	await fly.check();
	await blocked("addons");
	await fly.uncheck();
	await railway.uncheck();

	for (const { provider, id } of [
		{ provider: railway, id: "railway-api" },
		{ provider: fly, id: "fly-api" },
	]) {
		await provider.check();
		await compare(
			{
				name: "my-app",
				web: "tanstack-router",
				backend: "hono",
				rpc: "none",
				database: "none",
				addons: ["docker-api", id],
			},
			"my-app",
			true,
		);

		await docker.uncheck();
		await blocked("addons");
		await provider.uncheck();
		await docker.check();
	}

	await cloudflare.check();
	await blocked("addons");
	await docker.uncheck();
	await compare(
		{
			name: "my-app",
			web: "tanstack-router",
			backend: "hono",
			rpc: "none",
			database: "none",
			addons: ["cloudflare-api"],
		},
		"my-app",
		true,
	);

	await field("database").selectOption("postgresql");
	await blocked("addons");
	await cloudflare.uncheck();
	await docker.check();
	await field("databaseProvider").selectOption("none");
	await compare(
		{
			name: "my-app",
			web: "tanstack-router",
			backend: "hono",
			rpc: "none",
			database: "postgresql",
			databaseProvider: "none",
			addons: ["docker-api"],
		},
		"my-app",
		true,
	);

	await reset.click();
	await field("web").selectOption("tanstack-router");
	await field("backend").selectOption("hono");

	await page.getByRole("button", { name: "Add web app" }).press("Enter");
	await page.keyboard.type("admin");
	await field("client").press("Space");

	assert.match(await command.innerText(), /--web admin=nextjs\+client/);
	await compare(
		{
			name: "my-app",
			web: "tanstack-router",
			backend: "hono",
			webApps: [{ name: "admin", framework: "nextjs", client: true }],
		},
		"my-app",
	);

	await field("port").fill("3001");
	await blocked("port");
	await field("port").fill("4001");
	assert.equal(await command.innerText(), `${prefix} --config forge.json`);

	await field("appName").fill("dist");
	await blocked("appName");
	await field("appName").fill("web");
	await blocked("appName");

	await page.getByRole("button", { name: "Remove app" }).click();
	assert.deepEqual(
		JSON.parse((await page.locator("#export details pre").textContent()) ?? "")
			.webApps,
		[],
	);

	await reset.click();
	assert.equal(await command.textContent(), defaults);

	await page.locator('[data-default="addons"]').press("Space");
	await page.getByLabel("Expo EAS", { exact: true }).check();
	await blocked("addons");

	await field("nativeStyleFramework").selectOption("nativewind");
	await blocked("nativeStyleFramework");

	await page.getByLabel("Mobile", { exact: true }).press("Space");
	await page.getByLabel("Web", { exact: true }).press("Space");
	await compare(
		{
			name: "my-app",
			mobile: "expo",
			nativeStyleFramework: "nativewind",
			addons: ["expo-eas"],
		},
		"my-app",
		true,
	);

	await reset.click();

	await page.locator('[data-default="addons"]').press("Space");
	await page.getByLabel("Vercel Web", { exact: true }).press("Space");
	await blocked("rpc");

	await field("rpc").selectOption("none");
	await blocked("addons");

	await field("database").selectOption("none");
	await compare(
		{
			name: "my-app",
			web: "nextjs",
			rpc: "none",
			database: "none",
			addons: ["vercel-web"],
		},
		"my-app",
		true,
	);

	await page.getByLabel("GitHub Deploy", { exact: true }).check();
	await blocked("addons");
	await page.getByLabel("GitHub CI", { exact: true }).check();
	await compare(
		{
			name: "my-app",
			web: "nextjs",
			rpc: "none",
			database: "none",
			addons: ["vercel-web", "github-deploy", "github-ci"],
		},
		"my-app",
		true,
	);

	await field("webName").fill("github-deploy");
	await blocked("webName");
	await field("webName").fill("site");

	await page.locator("#add-app").click();
	await field("appName").fill("github-deploy");
	await blocked("appName");
	await page.getByRole("button", { name: "Remove app" }).click();

	await field("authentication").selectOption("workos");
	await blocked("addons");

	await reset.click();

	const literal = "Acme $(echo changed) 'example' & $HOME";
	await field("name").fill(literal);
	await field("slug").fill("safe-scope");

	await field("path").focus();
	await page.keyboard.type("projects/safe");
	await page.locator('[data-default="addons"]').press("Space");
	await page.locator("#empty-apps").press("Space");

	await compare(
		{
			name: literal,
			slug: "safe-scope",
			path: "projects/safe",
			web: "nextjs",
			addons: [],
			webApps: [],
		},
		"projects/safe",
		true,
	);

	for (const path of [
		"/outside",
		"../escape",
		"a/../../b",
		"C:\\outside",
		"..\\escape",
		"-option",
		".",
	]) {
		await field("path").fill(path);
		await blocked("path");
	}

	await reset.click();
	async function checkCreate(
		values: Record<string, unknown>,
		key?: string,
		reason?: RegExp,
	) {
		const cwd = await mkdtemp(join(root, "case-"));
		await writeFile(
			join(cwd, "forge.json"),
			JSON.stringify({ name: "my-app", web: "nextjs", ...values }),
		);

		if (key) await blocked(key);
		else {
			assert(await copy.isEnabled(), JSON.stringify(values));
			assert(await download.isEnabled());
		}

		enqueue(values, async () => {
			const result = run(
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

			if (reason) await assert.rejects(result, reason);
			else await result;
		});

		await reset.click();
	}

	async function stack(
		values: Record<string, string>,
		key?: string,
		reason?: RegExp,
	) {
		for (const [name, value] of Object.entries(values))
			await field(name).selectOption(value);

		await checkCreate(values, key, reason);
	}

	await field("name").fill("  ");
	await blocked("name");
	await reset.click();

	for (const slug of ["node_modules", "favicon.ico", "fs"]) {
		await field("slug").fill(slug);
		await checkCreate({ slug }, "slug", /reserved/);
	}

	await field("webName").fill("coverage");
	await checkCreate({ webName: "coverage" }, "webName", /coverage is reserved/);

	await page.locator("#add-app").click();
	await field("appName").fill("dist");
	await checkCreate(
		{ webApps: [{ name: "dist", framework: "nextjs" }] },
		"appName",
		/dist is reserved/,
	);

	await page.locator('[data-default="authMethods"]').press("Space");
	await page.locator('[name="authMethods"][value="passkey"]').press("Space");
	await checkCreate(
		{ authMethods: ["passkey"] },
		"authMethods",
		/Passkeys need another/,
	);

	for (const port of [3000, 3001, 3883]) {
		await field("backend").selectOption("hono");
		await page.locator("#add-app").click();
		await field("appName").fill("admin");
		await field("port").fill(String(port));

		await checkCreate(
			{
				backend: "hono",
				webApps: [{ name: "admin", framework: "nextjs", port }],
			},
			"port",
			new RegExp(`port ${port}\\b`),
		);
	}

	await stack({ backend: "elysia", web: "tanstack-router" });
	await stack(
		{ backend: "elysia", web: "react-router" },
		"backend",
		/Elysia does not support React Router/,
	);

	await stack({ backend: "none", orm: "drizzle" });
	await stack(
		{ backend: "none", databaseProvider: "neon" },
		"databaseProvider",
		/provider needs a database/,
	);

	await stack({ databaseProvider: "planetscale" });
	await stack({ database: "sqlite", databaseProvider: "turso" });
	await stack({ database: "postgresql", databaseProvider: "neon" });
	await stack(
		{ database: "mysql", databaseProvider: "neon" },
		"databaseProvider",
		/doesn't host/,
	);

	await stack(
		{ database: "sqlite", databaseProvider: "planetscale" },
		"databaseProvider",
		/doesn't host/,
	);

	await stack(
		{ database: "postgresql", databaseProvider: "turso" },
		"databaseProvider",
		/doesn't host/,
	);

	await stack(
		{ packageManager: "npm", catalogs: "scoped" },
		"catalogs",
		/pnpm Catalogs need pnpm/,
	);

	await stack({ database: "none", orm: "drizzle" }, "orm", /needs a database/);

	await stack(
		{ database: "none", authentication: "better-auth" },
		"authentication",
		/add an ORM/,
	);

	if (await field("authentication").locator('option[value="workos"]').count()) {
		const workos = {
			backend: "self",
			database: "none",
			orm: "none",
			rpc: "none",
			authentication: "workos",
		};

		for (const [key, value] of Object.entries(workos))
			await field(key).selectOption(value);

		await compare({ name: "my-app", web: "nextjs", ...workos }, "my-app");
		await page.locator('[data-default="authPlugins"]').press("Space");
		await checkCreate({ ...workos, authPlugins: [] });

		await stack({ authentication: "workos" }, "database", /WorkOS/i);
		await stack({ ...workos, rpc: "trpc" }, "rpc", /WorkOS/i);
		await stack({ ...workos, backend: "hono" }, "backend", /WorkOS/i);
		await stack(
			{ ...workos, web: "tanstack-start" },
			"authentication",
			/WorkOS/i,
		);
	}

	await stack(
		{ web: "tanstack-router", backend: "none", rpc: "trpc" },
		"rpc",
		/needs a backend/,
	);

	await stack(
		{ style: "none", uiLibrary: "radix" },
		"uiLibrary",
		/needs a styling framework/,
	);

	assert.equal(await page.locator("#issue").innerText(), "");
	assert.equal(await command.innerText(), defaults);
	await page.evaluate(() =>
		Object.defineProperty(navigator, "clipboard", { value: undefined }),
	);

	await copy.click();
	assert.equal(
		await page.evaluate(() => window.getSelection()?.toString()),
		defaults,
	);

	await verifyImports(page, root, env);
	await reset.click();
	assert.equal(await command.innerText(), defaults);

	for (let i = 0; i < checks.length; i += 4)
		await together(...checks.slice(i, i + 4).map((check) => check()));
}
