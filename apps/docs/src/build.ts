import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, FileSystem } from "effect";
import { builderPage } from "./builder-page.ts";
import {
	escapeHtml,
	examples,
	type Page,
	pages,
	type Section,
} from "./pages.ts";
import { recipePage } from "./recipes.ts";
import { readReference } from "./reference.ts";
import { verifyExamples } from "./registry.ts";

const {
	values: { release, integrity },
} = parseArgs({
	options: { release: { type: "string" }, integrity: { type: "string" } },
});

const load = Effect.gen(function* () {
	if (release === undefined && integrity === undefined) {
		if (!process.env.TURBO_HASH)
			execFileSync("pnpm", ["--filter", "@ryuugg/forge...", "build"], {
				stdio: "inherit",
			});

		return {
			reference: readReference("../../packages/cli/dist/index.mjs"),
			bytes: undefined,
		};
	}

	if (!release || !integrity)
		throw new Error("Release Inputs Missing: pass --release and --integrity.");

	const fs = yield* FileSystem.FileSystem;
	const bytes = Buffer.from(yield* fs.readFile(release));
	if (
		integrity !==
		`sha512-${createHash("sha512").update(bytes).digest("base64")}`
	)
		throw new Error("Release Integrity Mismatch: check the published tarball.");

	const directory = yield* fs.makeTempDirectoryScoped();
	execFileSync("tar", ["-xzf", "-", "-C", directory], { input: bytes });
	return {
		reference: readReference(join(directory, "package/dist/index.mjs")),
		bytes,
	};
});

const { reference, bytes } = await Effect.runPromise(
	load.pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

const routes = [
	...pages(reference, builderPage(reference)),
	recipePage(reference),
];

const repository = "https://github.com/ryuudotgg/forge";
const missing: Page = {
	path: "/404.html",
	title: "Page Not Found",
	intro: "Check the address or search the documentation.",
	sections: [],
};

function navigation(current: Page) {
	return routes
		.map((page) => {
			const active = page.path === current.path ? ' aria-current="page"' : "";
			const title = page.path === "/" ? "Overview" : page.title;
			const commands =
				page.path === "/commands/"
					? reference.commands
							.map(({ name }) => `<a href="/commands/#${name}">${name}</a>`)
							.join("")
					: "";

			return `<a href="${page.path}"${active}>${title}</a>${commands ? `<div>${commands}</div>` : ""}`;
		})
		.join("");
}

function searchLinks() {
	return routes
		.map((page) => {
			const sections = page.sections.map(
				({ id, title, body }) =>
					`<a href="${page.path}#${escapeHtml(id)}" data-content="${page.form ? "" : escapeHtml(body.replace(/<[^>]*>/g, " "))}">${escapeHtml(title)}<small>${page.title}</small></a>`,
			);

			return `<a href="${page.path}">${page.title}</a>${sections.join("")}`;
		})
		.join("");
}

function section({ id, title, body }: Section) {
	return `<section id="${escapeHtml(id)}" tabindex="-1"><h2><a href="#${escapeHtml(id)}">${escapeHtml(title)}</a></h2>${body}</section>`;
}

function render(page: Page) {
	const contents = page.sections.map(
		({ id, title }) => `<a href="#${escapeHtml(id)}">${escapeHtml(title)}</a>`,
	);

	const sections = page.sections.map(section).join("");
	const form = page.form;
	const body = form
		? `<form id="${form.id}" autocomplete="off" novalidate><div><a href="#${form.output.id}">Jump to command</a>${sections}</div>${section(form.output)}</form>`
		: sections || '<a href="/" class="next">Back to Forge Docs</a>';

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${page.title} | Forge Docs</title>
<link rel="stylesheet" href="/site.css">
<script src="/site.js" defer></script>
${form ? `<script type="module" src="${form.script}"></script>` : ""}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header><div class="bar">
<a class="brand" href="/"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="m2 9 14-7 14 7-14 7zm0 7 5-2.5 9 4.5 9-4.5 5 2.5-14 7zm0 7 5-2.5 9 4.5 9-4.5 5 2.5-14 7z"/></svg>Forge <span>Docs</span></a>
<span class="version">v${escapeHtml(reference.version)}${release ? "" : " Preview"}</span>
<search>
<label><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
<input type="search" aria-label="Search docs" placeholder="Search docs" autocomplete="off" aria-controls="results"><kbd>/</kbd></label>
<div id="results" hidden><p role="status">No matches. Try a command or flag.</p>${searchLinks()}</div>
</search>
<a class="github" href="${repository}">GitHub</a>
<button class="menu" aria-expanded="false" aria-controls="nav">Menu</button>
</div></header>
<div class="layout">
<nav id="nav" aria-label="Documentation">
<strong>Documentation</strong>${navigation(page)}
<strong>Community</strong>
<a href="${repository}/discussions">Discussions</a>
<a href="${repository}/issues">Report an Issue</a>
<a href="${repository}/blob/main/CONTRIBUTING.md">Contributing</a>
</nav>
<main id="main" tabindex="-1">
<div class="intro">${page.path === "/" ? '<img src="/layers.svg" alt="">' : ""}
<h1>${page.title}</h1><p>${escapeHtml(page.intro)}</p></div>
${!release && (form || sections.includes("<pre")) ? '<p class="preview">This preview uses the workspace CLI. To try it before release, replace the <code>pnpm dlx</code> invocation and package name with <code>node /path/to/forge/packages/cli/dist/index.mjs</code>.</p>' : ""}
${body}
</main>
${!form && contents.length ? `<aside><strong>On This Page</strong>${contents.join("")}</aside>` : ""}
</div>
</body></html>`;
}

const build = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const output = join(yield* fs.makeTempDirectoryScoped(), "site");
	yield* fs.makeDirectory(output, { mode: 0o755 });

	for (const page of [...routes, missing]) {
		const path = `${output}${page.path}`;
		if (page === missing) yield* fs.writeFileString(path, render(page));
		else {
			yield* fs.makeDirectory(path, { recursive: true });
			yield* fs.writeFileString(`${path}index.html`, render(page));
		}
	}

	for (const asset of ["site.css", "site.js", "layers.svg"])
		yield* fs.copyFile(`src/${asset}`, `${output}/${asset}`);

	for (const file of ["portal-vite.tar.gz", "studio-0.1.1.tar.gz"])
		yield* fs.copyFile(`tests/fixtures/${file}`, join(output, "recipes", file));

	for (const module of ["builder", "builder-link"]) {
		const source = yield* fs.readFileString(`src/${module}.ts`);
		yield* fs.writeFileString(
			join(output, `${module}.js`),
			stripTypeScriptTypes(source),
		);
	}

	const font = "@fontsource-variable/ibm-plex-sans";
	yield* fs.copyFile(
		fileURLToPath(
			import.meta.resolve(
				`${font}/files/ibm-plex-sans-latin-wght-normal.woff2`,
			),
		),
		join(output, "plex.woff2"),
	);

	yield* fs.copyFile(
		fileURLToPath(import.meta.resolve(`${font}/LICENSE`)),
		join(output, "plex-license.txt"),
	);

	if (bytes) {
		const { create, check } = examples(reference);
		yield* Effect.promise(async () => {
			const { verifyBuilder } = await import("./verify-builder.ts");
			await verifyExamples(
				reference.version,
				create,
				check,
				(version, root, env) => verifyBuilder(version, root, env, output),
				bytes,
			);
		});
	}

	yield* fs.remove("dist", { recursive: true, force: true });
	yield* fs.copy(output, "dist");
});

await Effect.runPromise(
	build.pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
