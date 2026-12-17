import { builtinModules } from "node:module";
import { escapeHtml, type Page } from "./pages.ts";
import { recipes } from "./recipes.ts";
import type { Reference } from "./reference.ts";

const labels: Record<string, string> = {
	pnpm: "pnpm",
	npm: "npm",
	web: "Web",
	mobile: "Mobile",
	none: "None",
	self: "Same app",
	flat: "Flat",
	scoped: "Scoped",
	mysql: "MySQL",
	postgresql: "PostgreSQL",
	sqlite: "SQLite",
	"base-ui": "Base UI",
	radix: "Radix UI",
	"email-password": "Email and password",
	"email-otp": "Email OTP",
	"magic-link": "Magic link",
	"two-factor": "Two-factor",
	planetscale: "PlanetScale",
	"prisma-postgres": "Prisma Postgres",
	smtp: "SMTP",
};

export function builderPage(ref: Reference): Page {
	const fields = new Map(ref.keys.map((field) => [field.name, field]));
	const entries = new Map(ref.entries.map((entry) => [entry.id, entry]));
	const flags =
		ref.commands.find((command) => command.name === "create")?.flags ?? [];

	function field(key: string) {
		const data = fields.get(key);
		if (!data?.enabled) throw new Error(`Missing Builder Field: ${key}`);
		return data;
	}

	function choices(key: string) {
		return field(key)
			.choices.filter(
				({ available, value }) =>
					available && entries.get(value)?.available !== false,
			)
			.map(({ value }) => {
				const entry = key === "packageManager" ? undefined : entries.get(value);
				const label =
					entry?.name ??
					labels[value] ??
					value.replace(/^./, (letter) => letter.toUpperCase());

				return { value: escapeHtml(value), label: escapeHtml(label), entry };
			});
	}

	function select(key: string, title: string, first = false) {
		const options = choices(key).map(
			({ value, label, entry }, index) =>
				`<option value="${value}"${first && index === 0 ? " selected" : ""} data-slots="${escapeHtml(entry?.slots?.join(" ") ?? "")}" data-hosts="${escapeHtml(entry?.frameworks?.join(" ") ?? "")}">${label}</option>`,
		);

		if (!options.length) throw new Error(`Missing Builder Options: ${key}`);

		if (key !== "webApps[].framework")
			options.unshift('<option value="">Forge default</option>');

		return `<label>${title}<select name="${key}">${options.join("")}</select></label>`;
	}

	function checks(key: string, title: string) {
		const boxes = choices(key).map(
			({ value, label }) =>
				`<label><input type="checkbox" name="${key}" value="${value}"${key === "platforms" && value === "web" ? " checked" : ""}>${label}</label>`,
		);

		return `<fieldset name="${key}-group"><legend>${title}</legend>${key === "platforms" ? "" : `<label><input type="checkbox" data-default="${key}" checked>Use default ${title.toLowerCase()}</label>`}<div class="checks">${boxes.join("")}</div></fieldset>`;
	}

	const addons = ref.entries
		.filter((entry) => entry.kind === "addon" && entry.available)
		.map((entry) => entry.id);

	const flagNames = flags.flatMap(
		({ label }) => label.match(/--[\w-]+/g) ?? [],
	);

	const pattern = escapeHtml(field("webName").pattern ?? "");
	const appName = `<input name="webName" placeholder="web" data-pattern="${pattern}" data-reserved="${escapeHtml([...addons, "root"].join(" "))}">`;
	return {
		path: "/builder/",
		title: "Stack Builder",
		intro:
			"Choose your apps and tools, then copy the command, download forge.json or share a link to your stack. Your choices stay in this browser until you share them.",
		form: {
			id: "builder",
			script: "/builder.js",
			output: {
				id: "export",
				title: "Create Your Project",
				body: `<p id="issue" role="alert"></p>
				<div class="terminal"><div><span>Terminal</span><button type="button" disabled>Copy</button></div><pre tabindex="0"><code data-version="${escapeHtml(ref.version)}" data-flags="${escapeHtml(flagNames.join(" "))}"></code></pre></div>
				<p id="save" hidden>Save <code>forge.json</code> in the directory where you run the command. Some choices require the file.</p>
				<button type="button" id="download" disabled>Download forge.json</button>
				<details><summary>View forge.json</summary><pre tabindex="0"></pre></details>
				<p id="share-info">The link includes stack choices and ports. It leaves out project, recipe and app names, the slug and the path.</p>
				<button type="button" id="share" aria-describedby="share-info" disabled>Share Stack Link</button>
				<p id="share-status" role="status"></p>
				<input type="url" id="share-link" aria-label="Stack link" readonly hidden>
				<button type="button" id="reset-stack">Reset to defaults</button><noscript>Enable JavaScript to build your stack.</noscript>`,
			},
		},
		sections: [
			{
				id: "project",
				title: "Project",
				body: `<template id="presets" data-configs="${escapeHtml(JSON.stringify(recipes.map(({ config }) => config)))}"></template>
				<button type="button" id="import">Import forge.json</button>
				<input type="file" id="config-file" accept=".json,application/json" hidden>
				<p id="import-status" role="status"></p>
				<div class="fields">
				<label>Project name<input name="name" value="my-app" required data-limit="${field("name").maxLength}"></label>
				${select("packageManager", "Package manager", true)}
				<label>Slug (optional)<input name="slug" placeholder="From project name" data-pattern="${escapeHtml(field("slug").pattern ?? "")}" data-reserved="${escapeHtml(builtinModules.join(" "))}"></label>
				<label>Path (optional)<input name="path" placeholder="./my-app"></label>
				</div>`,
			},
			{
				id: "apps",
				title: "Apps",
				body: `${checks("platforms", "Platforms")}
				<div class="fields">${select("web", "Primary web framework", true)}<label>Primary app name${appName}</label></div>
				<div id="secondary"></div>
				<label><input type="checkbox" id="empty-apps">No secondary web apps</label>
				<template id="app"><fieldset><legend>Secondary Web App</legend><div class="fields">
				<label>App name<input name="appName" required></label>${select("webApps[].framework", "Framework")}
				<label>Port (optional)<input name="port" type="number" min="1" max="65535" placeholder="Automatic"></label>
				<label><input name="client" type="checkbox">API client</label></div><button type="button">Remove app</button></fieldset></template>
				<button type="button" id="add-app">Add web app</button>
				<div class="fields">${select("mobile", "Mobile framework", true)}${select("nativeStyleFramework", "Mobile styling")}</div>`,
			},
			{
				id: "services",
				title: "Backend and Data",
				body: `<div class="fields">${select("backend", "Backend")}${select("rpc", "RPC")}${select("database", "Database")}${select("orm", "ORM")}${select("databaseProvider", "Database provider")}${select("emailProvider", "Email provider")}</div>`,
			},
			{
				id: "auth",
				title: "Authentication",
				body: `${select("authentication", "Authentication provider")}${checks("authMethods", "Sign-in methods")}${checks("authPlugins", "Auth plugins")}`,
			},
			{
				id: "tools",
				title: "Styling and Tools",
				body: `<div class="fields">${select("style", "Web styling")}${select("uiLibrary", "UI library")}${select("linter", "Linter")}${select("catalogs", "pnpm catalogs")}</div>${checks("addons", "Optional addons")}`,
			},
		],
	};
}
