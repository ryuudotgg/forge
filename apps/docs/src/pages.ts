import type { Reference } from "./reference.ts";

export interface Section {
	id: string;
	title: string;
	body: string;
}

export interface Page {
	path: string;
	title: string;
	intro: string;
	sections: Section[];
	form?: { id: string; script: string; output: Section };
}

export function escapeHtml(text: string) {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

export function shell(command: string, label = "Terminal") {
	return `<div class="terminal"><div><span>${escapeHtml(label)}</span><button type="button">Copy</button></div><pre tabindex="0"><code>${escapeHtml(command)}</code></pre></div>`;
}

function flags(options: Reference["globals"]) {
	return `<dl>${options
		.map(
			({ label, description }) =>
				`<dt><code>${escapeHtml(label)}</code></dt><dd>${escapeHtml(description)}</dd>`,
		)
		.join("")}</dl>`;
}

function commands(ref: Reference, check: string): Section[] {
	const sections: Section[] = [
		{ id: "global", title: "Global Options", body: flags(ref.globals) },
	];

	for (const command of ref.commands) {
		sections.push({
			id: command.name,
			title: command.label,
			body: `<p>${escapeHtml(command.description)}</p>${command.name === "create" ? '<p>See <a href="/configuration/">Configuration</a> for JSON keys and accepted values.</p>' : ""}${flags(command.flags)}`,
		});

		if (command.name === "init")
			sections.push({
				id: "init-mapping",
				title: "Map an existing workspace",
				body: `<p>Save this example as <code>mapping.json</code> in the root of a pnpm workspace. Each path must match a separate package in <code>pnpm-workspace.yaml</code>.</p>
 <pre tabindex="0"><code>{
  "modules": [
    { "path": "clients/site", "framework": "nextjs" },
    { "path": "services/api", "framework": "hono" }
  ]
}</code></pre>
 <p>Forge uses each package's unique name as its ID. The site must depend directly on <code>next</code> and the API on <code>hono</code>.</p>
 ${shell("forge init --config mapping.json --dry-run")}
 <p>Remove <code>--dry-run</code> to save the mapping in <code>.forge/</code>. Forge leaves your apps and dependencies alone. Forge refuses to take over existing files.</p>
 <p>To add editor settings and extension recommendations at the root, run this command.</p>
 ${shell("forge add vscode")}
 <p>To run root scripts in GitHub Actions, pin pnpm in <code>packageManager</code>, specify Node.js in <code>.nvmrc</code>, and commit <code>pnpm-lock.yaml</code>. Define at least one of <code>check</code>, <code>check:ws</code>, <code>typecheck</code>, or <code>test</code> in the root <code>package.json</code>.</p>
 ${shell("forge add github-ci")}
 <p>Each run installs dependencies with the frozen lockfile and runs the supported scripts it finds.</p>`,
			});

		if (command.name === "update")
			sections.push({
				id: "update-check",
				title: "forge update --check",
				body: `<p>Run this in the project root to check for updates without writing files.</p>
				${shell(check)}
				<h3>Exit Codes</h3>
				<dl><dt>0</dt><dd>The project is up to date.</dd>
				<dt>1</dt><dd>The check failed. Read the error and run it again.</dd>
				<dt>2</dt><dd>An update is waiting or a conflict needs attention. Use <code>--dry-run</code> in place of <code>--check</code> to inspect the changes.</dd></dl>
				<p>Forge can stop managing a starter file you edited. That counts as a pending update even if no files would change.</p>`,
			});
	}

	return sections;
}

function configuration(ref: Reference): Section[] {
	return ref.keys.map((key) => {
		const options = key.choices.map(
			({ value, available }) =>
				`<li><code>${escapeHtml(value)}</code>${available ? "" : " (announced)"}</li>`,
		);

		return {
			id: key.name,
			title: key.name,
			body: `<p class="type">${escapeHtml(key.type)}${key.enabled ? "" : " (announced)"}</p><p>${escapeHtml(key.description)}</p>${options.length ? `<ul class="choices">${options.join("")}</ul>` : ""}`,
		};
	});
}

function catalog(ref: Reference): Section[] {
	return ref.entries.map((entry) => ({
		id: entry.id,
		title: entry.name,
		body: `<p><code>${escapeHtml(entry.id)}</code> · ${escapeHtml(entry.kind)} · ${entry.available ? "Available" : "Announced"}</p><p>${escapeHtml(entry.summary)}</p>`,
	}));
}

export function examples(ref: Reference) {
	const run = `pnpm dlx @ryuugg/forge@${ref.version}`;
	const create = `${run} create --name demo --yes --no-install --no-git`;
	const check = `${run} update --check`;
	return { run, create, check };
}

export function pages(ref: Reference, builder: Page): Page[] {
	const { run, create, check } = examples(ref);
	const prerequisites =
		"Use Node.js 22 or later and pnpm 10 or later. On Windows, run Forge inside WSL.";

	return [
		{
			path: "/",
			title: "Forge CLI",
			intro:
				"Create a TypeScript monorepo with the frameworks and tools you choose. Forge keeps track of the files it manages as your project changes.",
			sections: [
				{
					id: "quick-start",
					title: "Quick Start",
					body: `<p>${prerequisites} Run this in a directory where <code>demo</code> doesn't exist.</p>${shell(create)}
					<p>Forge writes the project to <code>demo/</code> and skips dependency installation and Git setup.</p>
					<a class="next" href="/getting-started/">Explore Your First Project</a>`,
				},
				{
					id: "reference",
					title: "CLI Reference",
					body: `<ul class="reference">
					<li><a href="/commands/">Commands</a>Find the flags each command accepts.</li>
					<li><a href="/configuration/">Configuration</a>Choose values for a JSON config file.</li>
					<li><a href="/catalog/">Catalog</a>Look up a framework, template or addon by ID.</li></ul>`,
				},
			],
		},
		{
			path: "/getting-started/",
			title: "Getting Started",
			intro:
				"Build a Next.js project called demo and check it for updates. You can inspect the files before you install any dependencies.",
			sections: [
				{
					id: "create",
					title: "Create the Project",
					body: `<p>${prerequisites} If you ran Quick Start, skip to the next step. Otherwise, run this in a folder without a <code>demo</code> directory.</p>
					${shell(create)}<p><code>--yes</code> accepts the defaults. The last two flags skip dependency installation and Git setup.</p>`,
				},
				{
					id: "inspect",
					title: "Inspect the Files",
					body: `<p>Open the project root.</p>${shell("cd demo")}
					<dl><dt><code>apps/web/</code></dt><dd>The Next.js app lives here.</dd>
					<dt><code>packages/</code></dt><dd>Shared code includes authentication, database access and UI components.</dd>
					<dt><code>.forge/</code></dt><dd>Forge uses the manifest and lockfile to track what it wrote.</dd></dl>`,
				},
				{
					id: "check",
					title: "Check for Updates",
					body: `<p>Run the check from <code>demo/</code>.</p>${shell(check)}
					<p>On a fresh project, Forge reports that the project is up to date and exits with code 0. See <a href="/commands/#update-check">all exit codes</a>.</p>`,
				},
				{
					id: "start",
					title: "Run the App",
					body: `<p>Switch to the Node.js version in <code>.nvmrc</code>. Follow <strong>Environment</strong> and <strong>First commands</strong> in <code>demo/README.md</code> to install dependencies, prepare your database and start the app. Use a development database for <code>DATABASE_URL</code>.</p>`,
				},
			],
		},
		builder,
		{
			path: "/commands/",
			title: "Commands",
			intro: `Here, forge stands for ${run}. Run it without a command to start create. Global options work with every command. Options marked (soon) are unavailable.`,
			sections: commands(ref, check),
		},
		{
			path: "/configuration/",
			title: "Configuration",
			intro:
				"Pass a JSON object to forge create with --config <file>. Flags override the matching keys. Choices marked announced are unavailable. Forge checks that the choices work together.",
			sections: configuration(ref),
		},
		{
			path: "/catalog/",
			title: "Catalog",
			intro:
				"Use forge info <id> to inspect a framework, template or addon. Announced entries are unavailable in this version.",
			sections: catalog(ref),
		},
	];
}
