import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cp,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const domain = "forge.ryuu.gg";
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const generated = /^https:\/\/[a-z0-9-]+\.vercel\.app$/;

interface Site {
	version: string;
	digest: string;
}

interface Host {
	current(): Promise<(Site & { url: string; previous?: string }) | undefined>;
	upload(output: string, site: Site, previous?: string): Promise<string>;
	promote(url: string): Promise<void>;
}

export async function siteDigest(output: string, version: string) {
	assert.match(version, stable);
	const hash = createHash("sha256").update(version);
	const files = await readdir(output, { recursive: true, withFileTypes: true });
	const paths = [];
	for (const entry of files) {
		if (entry.isDirectory()) continue;
		assert(entry.isFile());
		paths.push(relative(output, join(entry.parentPath, entry.name)));
	}

	assert(paths.includes("index.html"));

	for (const path of paths.sort()) {
		const bytes = await readFile(join(output, path));
		if (path.endsWith(".html")) {
			assert(
				bytes.includes(`<span class="version">v${version}</span>`),
				`Invalid Release Page: ${path}`,
			);

			assert(!bytes.includes('class="preview"'));
		}

		hash.update(JSON.stringify([path, bytes.length])).update(bytes);
	}

	return hash.digest("hex");
}

export async function publish(
	output: string,
	site: Site,
	host: Host,
	request = fetch,
) {
	assert.equal(
		await siteDigest(output, site.version),
		site.digest,
		"Artifact Digest Mismatch",
	);

	async function current() {
		const live = await host.current();
		if (live) {
			assert.match(live.version, stable);
			assert(
				live.version.localeCompare(site.version, "en", { numeric: true }) <= 0,
				"Stale Release",
			);

			if (live.version === site.version)
				assert.equal(live.digest, site.digest, "Release Content Changed");
		}

		const response = await request(
			"https://registry.npmjs.org/-/package/@ryuugg%2fforge/dist-tags",
			{ redirect: "error", signal: AbortSignal.timeout(30000) },
		);

		assert(response.ok);
		assert.equal((await response.json()).latest, site.version, "Stale Release");
		return live;
	}

	async function privateUrl(url: string) {
		assert.match(url, generated);
		const response = await request(url, {
			redirect: "manual",
			signal: AbortSignal.timeout(30000),
		});

		await response.body?.cancel();
		const login = response.headers.get("location") ?? "";
		assert(
			[401, 403].includes(response.status) ||
				(response.status === 302 &&
					login.startsWith("https://vercel.com/sso-api?")),
			`Unprotected Deployment: ${url}`,
		);
	}

	const previous = await current();
	if (previous) await privateUrl(previous.url);
	if (previous?.previous) await privateUrl(previous.previous);
	if (previous?.digest === site.digest) return;

	const staged = await host.upload(output, site, previous?.url);
	await privateUrl(staged);
	assert.equal((await current())?.url, previous?.url, "Production Changed");

	await host.promote(staged);
	await privateUrl(staged);
	if (previous) await privateUrl(previous.url);
}

function deploymentUrl(value: string) {
	const url = value.startsWith("https://") ? value : `https://${value}`;
	assert.match(url, generated);
	return url;
}

function required(key: string) {
	const value = process.env[key];
	assert(value, `Missing Setting: ${key}`);
	return value;
}

async function deploy(output: string, site: Site) {
	required("VERCEL_TOKEN");
	const projectId = required("VERCEL_PROJECT_ID");
	const orgId = required("VERCEL_ORG_ID");
	assert.match(projectId, /^prj_[a-zA-Z0-9]+$/);
	assert.match(orgId, /^team_[a-zA-Z0-9]+$/);

	const cwd = await mkdtemp(join(tmpdir(), "forge-vercel-"));
	async function vercel(...args: string[]) {
		const result = await run("vercel", [...args, "--scope", orgId], {
			cwd,
			timeout: 300000,
		}).catch(() => {
			throw new Error(`Vercel Command Failed: ${args[0]}`);
		});

		return result.stdout.trim();
	}

	try {
		const root = join(cwd, ".vercel");
		const build = join(root, "output");
		await mkdir(root);
		await writeFile(
			join(root, "project.json"),
			JSON.stringify({ projectId, orgId, projectName: "forge-docs" }),
		);

		await publish(output, site, {
			async current() {
				const project = JSON.parse(
					await vercel("api", `/v9/projects/${projectId}`),
				);

				assert.equal(project.id, projectId);
				assert.equal(project.accountId, orgId);
				assert.equal(project.name, "forge-docs");
				assert(!project.link && project.previewDeploymentsDisabled === true);
				assert.equal(
					project.ssoProtection?.deploymentType,
					"all_except_custom_domains",
				);

				const { domains, pagination } = JSON.parse(
					await vercel("api", `/v9/projects/${projectId}/domains`),
				);

				assert(!pagination?.next);
				assert.deepEqual(
					domains
						.filter(
							({ name }: { name: string }) => !name.endsWith(".vercel.app"),
						)
						.map(({ name }: { name: string }) => name),
					[domain],
				);

				const live = project.targets.production;
				if (!live) return;

				assert(live.alias.includes(domain));
				return {
					version: live.meta.forgeVersion,
					digest: live.meta.forgeDigest,
					url: deploymentUrl(live.url),
					previous: live.meta.forgePrevious,
				};
			},
			async upload(dist, { version, digest }, previous) {
				await mkdir(build);
				await cp(dist, join(build, "static"), { recursive: true });
				const routes = [
					{ src: "^/$", dest: "/index.html" },
					{ src: "^/([a-z-]+)/$", dest: "/$1/index.html", continue: true },
					{ handle: "filesystem" },
					{ src: "/.*", dest: "/404.html", status: 404 },
				];

				await writeFile(
					join(build, "config.json"),
					JSON.stringify({ version: 3, routes }),
				);

				const { deployment } = JSON.parse(
					await vercel(
						"deploy",
						"--json",
						"--prebuilt",
						"--prod",
						"--skip-domain",
						"--yes",
						"--meta",
						`forgeVersion=${version}`,
						"--meta",
						`forgeDigest=${digest}`,
						...(previous ? ["--meta", `forgePrevious=${previous}`] : []),
					),
				);

				assert.equal(deployment.readyState, "READY");
				assert.equal(deployment.target, "production");
				assert.equal(deployment.productionUrl, null);
				return deploymentUrl(deployment.url);
			},
			async promote(url) {
				await vercel("promote", url, "--yes");
			},
		});
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	assert.equal(process.env.GITHUB_REPOSITORY, "ryuudotgg/forge");
	assert.equal(process.env.GITHUB_REF, "refs/heads/main");
	assert(["push", "workflow_dispatch"].includes(required("GITHUB_EVENT_NAME")));
	await deploy("dist", {
		version: required("RELEASE_VERSION"),
		digest: required("SITE_DIGEST"),
	});
}
