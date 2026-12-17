import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { publish, siteDigest } from "../src/publish.ts";

test("only the latest verified site can replace production", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "forge-deploy-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	async function build(version: string) {
		await writeFile(
			join(root, "index.html"),
			`<span class="version">v${version}</span>`,
		);

		return { version, digest: await siteDigest(root, version) };
	}

	type Site = Awaited<ReturnType<typeof build>>;
	const staged = new Map<string, Site & { previous?: string }>();
	const reads = new Set<string>();
	let production: string | undefined;
	let latest = "0.9.0";

	let uploadFails = false;
	let exposed: string | undefined;
	let leakPrevious = false;
	let supersede = false;

	const host = {
		async current() {
			if (!production) return;

			const site = staged.get(production);
			assert(site);
			return { ...site, url: production };
		},
		async upload(_: string, site: Site, previous?: string) {
			if (uploadFails) throw new Error("Upload Failed");

			const url = `https://forge-${staged.size}.vercel.app`;
			staged.set(url, { ...site, previous });
			if (supersede) latest = "0.11.0";
			return url;
		},
		async promote(url: string) {
			assert(staged.has(url));
			if (leakPrevious) exposed = production;
			production = url;
		},
	};

	const send = (site: Site) =>
		publish(root, site, host, async (input) => {
			const url = String(input);
			if (
				url === "https://registry.npmjs.org/-/package/@ryuugg%2fforge/dist-tags"
			)
				return Response.json({ latest });

			assert(staged.has(url));
			reads.add(url);
			if (exposed === url) return new Response("public");
			return Response.redirect(`https://vercel.com/sso-api?url=${url}`, 302);
		});

	const first = await build(latest);
	await send(first);
	assert.equal((await host.current())?.version, "0.9.0");
	const original = production;
	assert(original);

	await send(first);
	assert.equal(staged.size, 1);

	latest = "0.10.0";
	const next = await build(latest);
	uploadFails = true;
	await assert.rejects(send(next), /Upload Failed/);
	assert.equal(production, original);

	uploadFails = false;
	supersede = true;
	await assert.rejects(send(next), /Stale Release/);
	assert.equal(production, original);

	supersede = false;
	latest = next.version;
	exposed = `https://forge-${staged.size}.vercel.app`;
	await assert.rejects(send(next), /Unprotected Deployment/);
	assert.equal(production, original);

	assert(staged.has(exposed));

	exposed = undefined;
	leakPrevious = true;
	await assert.rejects(send(next), /Unprotected Deployment/);
	assert.equal((await host.current())?.version, next.version);
	await assert.rejects(send(next), /Unprotected Deployment/);

	leakPrevious = false;
	exposed = undefined;
	reads.clear();

	await send(next);
	assert.equal((await host.current())?.version, next.version);
	assert(production && reads.has(production) && reads.has(original));

	const promoted = production;
	await send(next);
	assert.equal(production, promoted);

	await writeFile(join(root, "site.js"), "changed");
	await assert.rejects(send(next), /Artifact Digest Mismatch/);
	latest = first.version;
	await assert.rejects(send(await build(first.version)), /Stale Release/);
	assert.equal(production, promoted);

	await writeFile(
		join(root, "index.html"),
		'<span class="version">v0.10.0 Preview</span>',
	);

	await assert.rejects(send(next), /Invalid Release Page/);
	await assert.rejects(build("1.0.0-beta.1"));
	assert.equal(production, promoted);
});

test("the deployment entry point refuses pull requests before accessing Vercel", () => {
	assert.throws(
		() =>
			execFileSync(process.execPath, ["src/publish.ts"], {
				env: {
					NODE_ENV: "test",
					GITHUB_EVENT_NAME: "pull_request",
					GITHUB_REF: "refs/heads/main",
					GITHUB_REPOSITORY: "ryuudotgg/forge",
				},
				stdio: "pipe",
			}),
		/GITHUB_EVENT_NAME/,
	);
});
