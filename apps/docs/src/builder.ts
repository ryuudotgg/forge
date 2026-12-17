import { readStackLink, record, stackLink } from "./builder-link.js";

interface App {
	name: string;
	framework: string;
	client?: boolean;
	port?: number;
}

interface Draft {
	values: Record<string, string>;
	lists: Record<string, string[]>;
	apps?: App[];
}

function element<T extends HTMLElement = HTMLElement>(
	selector: string,
	root: ParentNode = document,
) {
	const node = root.querySelector<T>(selector);
	if (!node) throw new Error(`Missing Builder Control: ${selector}`);
	return node;
}

const form = element<HTMLFormElement>("#builder");
const secondary = element("#secondary");
const add = element<HTMLButtonElement>("#add-app");
const emptyApps = element<HTMLInputElement>("#empty-apps");

const command = element("#export code[data-version]");
const copy = element<HTMLButtonElement>("#export .terminal button");
const download = element<HTMLButtonElement>("#download");
const share = element<HTMLButtonElement>("#share");
const shareStatus = element("#share-status");
const shareLink = element<HTMLInputElement>("#share-link");

const feedback = document.createElement("small");
feedback.className = "field-error";
feedback.setAttribute("aria-hidden", "true");

const preview = element("#export details pre");
const issue = element("#issue");
const save = element("#save");
const flags = new Set(command.dataset.flags?.split(" "));
const lists = form.querySelectorAll<HTMLInputElement>("[data-default]");

const fields = new Map<string, HTMLInputElement | HTMLSelectElement>();
for (const node of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
	"input:not([type]),select",
))
	fields.set(node.name, node);

const boxes = form.querySelectorAll<HTMLInputElement>(
	'input[type="checkbox"][name]',
);

const picker = element<HTMLInputElement>("#config-file");
const status = element("#import-status");
let listOrder: Draft["lists"] = {};
let explicitPlatforms = false;

function control(name: string, root: ParentNode = form) {
	return element<HTMLInputElement | HTMLSelectElement>(
		`[name="${name}"]`,
		root,
	);
}

function option(name: string, value: string | undefined) {
	const select = fields.get(name);
	if (select instanceof HTMLSelectElement)
		return Array.from(select.options).find((item) => item.value === value);
}

function impliedPlatforms(values: Draft["values"]) {
	const implied = ["web", "mobile"].filter((key) => values[key]);
	return implied.length ? implied : ["web"];
}

function effective(draft: Draft) {
	const values = { ...draft.values };
	const platforms = draft.lists.platforms ?? impliedPlatforms(values);
	for (const key of platforms)
		values[key] ??= element<HTMLOptionElement>(
			`select[name="${key}"] option[selected]`,
		).value;

	values.packageManager ??= "pnpm";
	values.backend ??= option("web", values.web)
		?.dataset.slots?.split(" ")
		.includes("api")
		? "self"
		: "hono";

	return { ...draft, values };
}

function factsFor(values: Draft["values"]) {
	return {
		limit: Number(control("name").dataset.limit),
		slug: control("slug").dataset,
		app: control("webName").dataset,
		web: option("web", values.web)?.dataset.slots?.split(" ") ?? [],
		backend: option("backend", values.backend)?.dataset.slots?.split(" ") ?? [],
		nativeHosts:
			option(
				"nativeStyleFramework",
				values.nativeStyleFramework,
			)?.dataset.hosts?.split(" ") ?? [],
	};
}

type Facts = ReturnType<typeof factsFor>;

function syncControls() {
	const platforms = new FormData(form).getAll("platforms");
	for (const key of ["web", "webName", "mobile"])
		control(key).disabled = !platforms.includes(
			key === "webName" ? "web" : key,
		);

	add.disabled = control("web").disabled;
	emptyApps.disabled =
		secondary.childElementCount > 0 || (add.disabled && !emptyApps.checked);

	for (const toggle of lists)
		for (const input of form.querySelectorAll<HTMLInputElement>(
			`[name="${toggle.dataset.default}"]`,
		))
			input.disabled = toggle.checked;
}

function readDraft(): Draft {
	const data = new FormData(form);
	const values: Record<string, string> = {};
	for (const node of fields.values())
		if (!node.disabled && node.value) values[node.name] = node.value.trim();

	function ordered(key: string) {
		const current = data.getAll(key).map(String);
		const previous = listOrder[key] ?? [];
		return [
			...previous.filter((id) => current.includes(id)),
			...current.filter((id) => !previous.includes(id)),
		];
	}

	const chosen: Record<string, string[]> = {};
	const platforms = ordered("platforms");
	const implied = impliedPlatforms(values);
	if (
		explicitPlatforms ||
		platforms.length !== implied.length ||
		platforms.some((key) => !implied.includes(key))
	)
		chosen.platforms = platforms;

	for (const toggle of lists) {
		const key = toggle.dataset.default;
		if (key && !toggle.checked) chosen[key] = ordered(key);
	}

	const apps = Array.from(secondary.querySelectorAll("fieldset"), (row) => {
		const port = element<HTMLInputElement>('[name="port"]', row);
		const client = element<HTMLInputElement>('[name="client"]', row);
		return {
			name: control("appName", row).value.trim(),
			framework: control("webApps[].framework", row).value,
			...(client.checked || client.hasAttribute("data-explicit")
				? { client: client.checked }
				: {}),
			...(port.value || port.validity.badInput
				? { port: port.valueAsNumber }
				: {}),
		};
	});

	return {
		values,
		lists: chosen,
		apps:
			apps.length || (emptyApps.checked && !emptyApps.disabled)
				? apps
				: undefined,
	};
}

function inside(path: string) {
	if (/^(?:[-/\\]|[a-z]:)/i.test(path)) return false;

	for (const separator of [/\//, /[/\\]/]) {
		const parts: string[] = [];
		for (const segment of path.split(separator)) {
			if (!segment || segment === ".") continue;
			if (segment === "..") {
				if (!parts.pop()) return false;
			} else parts.push(segment);
		}

		if (!parts.length || parts[0]?.toLowerCase() === "forge.json") return false;
	}

	return true;
}

function projectSlug({ name = "", slug }: Draft["values"]) {
	return (
		slug ??
		name
			.toLowerCase()
			.replace(/[^\w\s-]/g, "")
			.replace(/[\s_-]+/g, "-")
			.replace(/^-|-$/g, "")
	);
}

function projectIssue(values: Draft["values"], { limit, slug: rules }: Facts) {
	const { name = "", path } = values;
	if (!name || [...name].length > limit)
		return {
			field: "name",
			message: `Enter a project name of up to ${limit} characters.`,
		};

	const scope = projectSlug(values);
	if (
		scope.length > limit ||
		!new RegExp(rules.pattern ?? "").test(scope) ||
		rules.reserved?.split(" ").includes(scope) ||
		["favicon.ico", "node_modules"].includes(scope)
	)
		return {
			field: "slug",
			message:
				"Choose a valid, unreserved npm slug starting with a lowercase letter or number.",
		};

	if (!inside(path ?? scope))
		return {
			field: "path",
			message:
				"Choose a relative path to a new directory inside the working directory.",
		};
}

function appIssue(
	{ values: v, apps = [], lists }: Draft,
	standalone: boolean,
	facts: Facts,
) {
	if (!v.web && !v.mobile)
		return { field: "platforms", message: "Select at least one platform." };

	if (!v.web && apps.length)
		return {
			field: "platforms",
			message: "Enable Web or remove the secondary web apps.",
		};

	const rules = facts.app;
	const pattern = new RegExp(rules.pattern ?? "");
	const names = new Set(rules.reserved?.split(" "));

	let port = v.web === "react-router" ? 5173 : 3000;
	const ports = new Set([port]);
	if (standalone) ports.add(3001);
	if (
		v.emailProvider !== "none" &&
		(v.emailProvider ||
			standalone ||
			lists.addons?.includes("worker") ||
			facts.web.includes("api"))
	)
		ports.add(3883);

	for (const [index, name] of [
		v.webName ?? "web",
		...apps.map((app) => app.name),
	].entries()) {
		const app = apps[index - 1];
		if (!pattern.test(name) || names.has(name))
			return {
				field: app ? "appName" : "webName",
				index: index - 1,
				message:
					"Use a unique, unreserved app name starting with a lowercase letter. Use lowercase letters, numbers and hyphens.",
			};

		names.add(name);
		if (!app) continue;

		port += 1;
		if (port === 3001) port += 1;
		const actual = app.port ?? port;
		if (
			ports.has(actual) ||
			!Number.isInteger(actual) ||
			actual < 1 ||
			actual > 65535
		)
			return {
				field: "port",
				index: index - 1,
				message: "Choose an unused port from 1 to 65535.",
			};

		ports.add(actual);
	}
}

function validate(input: Draft) {
	const draft = effective(input);
	const facts = factsFor(draft.values);
	const { values: v, lists } = draft;

	const webSlots = v.web ? facts.web : [];
	const standalone = v.backend !== "self" && v.backend !== "none";
	const slots = standalone ? facts.backend : webSlots;
	const host = slots.includes("auth");

	const problem = projectIssue(v, facts) ?? appIssue(draft, standalone, facts);
	if (problem) return problem;

	if (v.catalogs && v.packageManager !== "pnpm")
		return {
			field: "catalogs",
			message:
				"pnpm catalogs require pnpm. Choose Forge default or switch package managers.",
		};

	if (
		v.nativeStyleFramework &&
		v.nativeStyleFramework !== "none" &&
		(!v.mobile || !facts.nativeHosts.includes(v.mobile))
	)
		return {
			field: "nativeStyleFramework",
			message:
				"NativeWind requires Expo. Enable Mobile or change mobile styling.",
		};

	if (v.style && v.style !== "none" && !v.web)
		return { field: "style", message: "Web styling needs a web app." };

	if (v.uiLibrary && (!v.web || v.style === "none"))
		return {
			field: "uiLibrary",
			message: "A UI library needs a web app with styling.",
		};

	if (v.backend === "elysia") {
		const clients = [
			v.web,
			...(draft.apps ?? [])
				.filter((app) => app.client)
				.map((app) => app.framework),
		];

		if (
			v.mobile ||
			clients.some((id) => id && id !== "nextjs" && id !== "tanstack-router")
		)
			return {
				field: "backend",
				message: "Elysia supports Next.js and TanStack Router clients.",
			};

		if (
			lists.authMethods?.some((id) => id !== "email-password") ||
			lists.authPlugins?.length
		)
			return {
				field: "backend",
				message: "Elysia supports email and password without auth plugins.",
			};
	}

	if (v.backend === "self" && !webSlots.includes("api"))
		return {
			field: "backend",
			message:
				"Choose a separate backend or a web framework that can host the API.",
		};

	if (v.rpc && v.rpc !== "none" && !slots.includes(v.rpc))
		return {
			field: "rpc",
			message: "Choose a backend that supports this RPC provider.",
		};

	const database = v.database ?? (v.backend === "none" ? undefined : "mysql");
	const provider = v.databaseProvider;
	if (
		provider &&
		provider !== "none" &&
		!(database === "mysql"
			? provider === "planetscale"
			: database === "sqlite"
				? provider === "turso"
				: database === "postgresql" && provider !== "turso")
	)
		return {
			field: "databaseProvider",
			message: "Choose a provider that hosts the selected database.",
		};

	if (database === "none" && v.orm && v.orm !== "none")
		return { field: "orm", message: "Choose a database for the ORM." };

	const orm =
		v.orm ?? (database && database !== "none" ? "drizzle" : undefined);

	if (lists.addons?.includes("production-check")) {
		const supported =
			v.backend === "hono"
				? v.web === "nextjs" || v.web === "tanstack-router"
				: v.web === "nextjs" && !standalone;

		if (!supported || v.mobile || draft.apps?.length)
			return {
				field: "addons",
				message:
					"Production Check needs one Next.js or TanStack Router app with Hono, or one self-hosted Next.js app.",
			};
	}

	if (lists.addons?.includes("redis-cache") && v.backend !== "hono")
		return {
			field: "addons",
			message: "Choose Hono as the backend to use Redis Cache.",
		};

	if (
		lists.addons?.includes("local-services") &&
		!lists.addons.includes("redis-cache") &&
		(database !== "postgresql" || provider !== "none")
	)
		return {
			field: "addons",
			message:
				"Choose PostgreSQL with no database provider or select Redis Cache to use Local Services.",
		};

	const singleHonoApi =
		v.packageManager === "pnpm" &&
		v.web === "tanstack-router" &&
		v.backend === "hono" &&
		!draft.apps?.length &&
		!v.mobile &&
		!v.desktop &&
		v.rpc === "none" &&
		!lists.addons?.includes("worker") &&
		(!v.emailProvider || v.emailProvider === "none");

	const providers = lists.addons?.filter(
		(id) =>
			id === "cloudflare-api" || id === "railway-api" || id === "vercel-web",
	);

	if (providers && providers.length > 1)
		return {
			field: "addons",
			message:
				"Choose only one deployment provider from Cloudflare API, Railway API and Vercel Web.",
		};

	if (
		lists.addons?.includes("railway-api") &&
		!lists.addons.includes("docker-api")
	)
		return {
			field: "addons",
			message: "Select Docker API to use Railway API.",
		};

	if (lists.addons?.includes("cloudflare-api")) {
		if (
			!singleHonoApi ||
			database !== "none" ||
			(v.authentication && v.authentication !== "none") ||
			lists.addons.some((id) => id === "docker-api" || id === "redis-cache")
		)
			return {
				field: "addons",
				message:
					"Cloudflare API needs pnpm, one TanStack Router app and Hono without RPC, storage, auth, email, Redis, Docker API or a worker.",
			};
	}

	if (lists.addons?.includes("docker-api")) {
		const plain =
			database === "none" && (!v.authentication || v.authentication === "none");

		const withAuth =
			database === "postgresql" &&
			provider === "none" &&
			orm === "drizzle" &&
			(!v.authentication || v.authentication === "better-auth");

		if (
			!singleHonoApi ||
			lists.authMethods?.some(
				(method) => method === "magic-link" || method === "email-otp",
			) ||
			(!plain && !withAuth)
		)
			return {
				field: "addons",
				message:
					"Docker API needs pnpm, one TanStack Router app and Hono without RPC, email or a worker. Choose no database, or Better Auth with Drizzle and PostgreSQL without a hosted provider.",
			};
	}

	if (v.authentication === "workos") {
		if (v.web !== "nextjs" || v.mobile || draft.apps?.length)
			return {
				field: "authentication",
				message: "WorkOS requires a single Next.js web app without mobile.",
			};

		if (lists.addons?.includes("worker"))
			return { field: "addons", message: "Remove the worker to use WorkOS." };

		if (standalone)
			return {
				field: "backend",
				message: "Choose Same app so Next.js can host WorkOS.",
			};

		if (database && database !== "none")
			return { field: "database", message: "Set Database to None for WorkOS." };

		if (v.rpc !== "none" && (v.rpc || v.backend !== "none"))
			return { field: "rpc", message: "Set RPC to None for WorkOS." };

		if (lists.authMethods || lists.authPlugins?.length)
			return {
				field: lists.authMethods ? "authMethods" : "authPlugins",
				message: "Use the default sign-in methods and plugins for WorkOS.",
			};
	}

	const auth = host && orm && orm !== "none";
	if (v.authentication === "better-auth" && !auth)
		return {
			field: "authentication",
			message: "Better Auth needs an API host, a database and an ORM.",
		};

	if (lists.addons?.includes("vercel-web")) {
		if (
			v.packageManager !== "pnpm" ||
			v.web !== "nextjs" ||
			standalone ||
			v.mobile ||
			draft.apps?.length ||
			lists.addons.includes("worker")
		)
			return {
				field: "addons",
				message:
					"Vercel Web needs pnpm and one self-hosted Next.js app without a worker.",
			};

		if (v.rpc !== "none" && (v.rpc || v.backend !== "none"))
			return {
				field: "rpc",
				message: "Choose None for RPC to use Vercel Web.",
			};

		const plain =
			(!database || database === "none") &&
			(!v.authentication || v.authentication === "none");

		const authenticated =
			database === "postgresql" &&
			orm === "drizzle" &&
			(!v.authentication || v.authentication === "better-auth");

		if (!plain && !authenticated)
			return {
				field: "addons",
				message:
					"For Vercel Web, use Better Auth with Drizzle and PostgreSQL or leave out auth and the database.",
			};
	}

	const methods = lists.authMethods;
	const plugins = lists.authPlugins ?? [];
	if ((methods || plugins.length) && (!auth || v.authentication === "none"))
		return {
			field: methods ? "authMethods" : "authPlugins",
			message: "Sign-in methods and plugins require Better Auth.",
		};

	if (methods?.length === 0)
		return {
			field: "authMethods",
			message: "Choose a sign-in method or use the default sign-in methods.",
		};

	if (methods?.includes("passkey") && (!v.web || methods.length === 1))
		return {
			field: "authMethods",
			message: "Passkeys need a web app and another sign-in method.",
		};

	const email = methods?.some(
		(id) => id === "magic-link" || id === "email-otp",
	);

	if (email && v.emailProvider === "none")
		return {
			field: "emailProvider",
			message: "Magic links and email OTP need an email provider.",
		};

	if (email && plugins.includes("two-factor"))
		return {
			field: "authPlugins",
			message:
				"Two-factor authentication conflicts with magic links and email OTP.",
		};

	if (
		plugins.some((id) => id === "username" || id === "two-factor") &&
		!(methods ? methods.includes("email-password") : standalone || v.mobile)
	)
		return {
			field: "authPlugins",
			message:
				"Username and two-factor plugins require email and password sign-in.",
		};
}

const aliases: Record<string, string> = {
	authentication: "auth",
	nativeStyleFramework: "native-style",
	emailProvider: "email",
};

function quote(value: string) {
	return /^[\w./+=-]+$/.test(value)
		? value
		: `'${value.replaceAll("'", "'\\''")}'`;
}

function exportDraft({ values, lists, apps }: Draft) {
	const config = {
		...values,
		...lists,
		webApps: apps,
	};

	const prefix = `pnpm dlx @ryuugg/forge@${command.dataset.version} create`;
	const args = ["--yes"];
	let needsFile =
		Object.keys(lists).length > 0 ||
		apps?.length === 0 ||
		!!apps?.some((app) => app.port !== undefined || app.client === false);

	for (const [key, value] of Object.entries(values)) {
		const flag = `--${aliases[key] ?? key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
		if (!flags.has(flag)) needsFile = true;
		args.push(`${flag}${value.startsWith("-") ? "=" : " "}${quote(value)}`);
	}

	for (const app of apps ?? [])
		args.push(
			`--web ${quote(`${app.name}=${app.framework}${app.client ? "+client" : ""}`)}`,
		);

	return {
		json: `${JSON.stringify(config, null, 2)}\n`,
		needsFile,
		text: `${prefix} ${needsFile ? "--config forge.json" : args.join(" ")}`,
	};
}

function update() {
	picker.value = "";
	status.textContent = "";
	syncControls();
	const draft = readDraft();
	listOrder = draft.lists;

	const scope = projectSlug(draft.values);
	element<HTMLInputElement>('[name="path"]').placeholder = scope
		? `./${scope}`
		: "Project directory";

	const problem = validate(draft);
	const output = problem ? undefined : exportDraft(draft);

	copy.disabled = download.disabled = share.disabled = !output;
	shareStatus.textContent = "";
	shareLink.hidden = true;
	shareLink.value = "";

	copy.textContent = "Copy";
	command.textContent = output?.text ?? "";

	preview.textContent = output?.json ?? "";
	save.hidden = !output?.needsFile;
	issue.textContent = problem?.message ?? "";

	for (const node of form.querySelectorAll("[aria-invalid]")) {
		node.removeAttribute("aria-invalid");
		node.removeAttribute("aria-describedby");
	}

	feedback.remove();
	if (!problem) return;

	const index =
		"index" in problem && typeof problem.index === "number" ? problem.index : 0;

	const field =
		form.querySelector(`[name="${problem.field}-group"]`) ??
		form.querySelectorAll(`[name="${problem.field}"]`)[Math.max(index, 0)];

	field?.setAttribute("aria-invalid", "true");
	field?.setAttribute("aria-describedby", "issue");
	feedback.textContent = problem.message;
	const group = field?.closest("fieldset[name]") ?? field?.closest("label");

	group?.append(feedback);
}

function addApp() {
	const template = element<HTMLTemplateElement>("#app");
	emptyApps.checked = false;
	secondary.append(template.content.cloneNode(true));
	const row = element("fieldset:last-child", secondary);
	element("button", row).addEventListener("click", () => {
		row.remove();
		emptyApps.checked = !secondary.childElementCount;
		add.focus();
		update();
	});

	return row;
}

add.addEventListener("click", () => {
	control("appName", addApp()).focus();
	update();
});

download.addEventListener("click", () => {
	const url = URL.createObjectURL(
		new Blob([preview.textContent], { type: "application/json" }),
	);

	const link = document.createElement("a");
	link.href = url;
	link.download = "forge.json";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function readApp(value: unknown, index: number): App | string {
	const path = `webApps[${index}]`;
	if (!record(value)) return path;

	for (const key of Object.keys(value))
		if (!["name", "framework", "client", "port"].includes(key))
			return `${path}.${key}`;

	const { name, framework, client, port } = value;
	if (typeof name !== "string" || name !== name.trim()) return `${path}.name`;
	if (typeof framework !== "string" || !framework || !option("web", framework))
		return `${path}.framework`;

	if (client !== undefined && typeof client !== "boolean")
		return `${path}.client`;

	if (port !== undefined && typeof port !== "number") return `${path}.port`;

	return { name, framework, client, port };
}

function decode(input: unknown): Draft | string {
	if (!record(input)) return "JSON";

	const draft: Draft = { values: {}, lists: {} };
	for (const [key, value] of Object.entries(input)) {
		if (key === "webApps") {
			if (!Array.isArray(value)) return key;

			draft.apps = [];

			for (const [index, item] of value.entries()) {
				const app = readApp(item, index);
				if (typeof app === "string") return app;
				draft.apps.push(app);
			}

			continue;
		}

		const field = fields.get(key);
		if (field) {
			if (
				typeof value !== "string" ||
				!value ||
				value !== value.trim() ||
				/[\r\n\0]/.test(value)
			)
				return key;

			if (field instanceof HTMLSelectElement && !option(key, value)) return key;

			draft.values[key] = value;
			continue;
		}

		const choices = Array.from(boxes).filter((box) => box.name === key);
		if (
			!choices.length ||
			!Array.isArray(value) ||
			new Set(value).size !== value.length
		)
			return key;

		const selected: string[] = [];
		for (const id of value) {
			if (typeof id !== "string" || !choices.some((box) => box.value === id))
				return key;

			selected.push(id);
		}

		draft.lists[key] = selected;
	}

	const { values, lists } = draft;
	const platforms = lists.platforms ?? impliedPlatforms(values);
	if (
		!platforms.length ||
		(values.web && !platforms.includes("web")) ||
		(values.mobile && !platforms.includes("mobile"))
	)
		return "platforms";

	if (!platforms.includes("web")) {
		if (values.webName) return "webName";
		if (draft.apps?.length) return "webApps";
	}

	const problem = validate(draft);
	if (!problem) return draft;
	if (
		"index" in problem &&
		typeof problem.index === "number" &&
		problem.index >= 0
	)
		return `webApps[${problem.index}].${problem.field === "appName" ? "name" : problem.field}`;

	return problem.field;
}

share.addEventListener("click", async () => {
	const draft = readDraft();
	if (validate(draft)) return update();

	const choices = Object.entries(draft.values).filter(([key, value]) =>
		option(key, value),
	);
	const url = stackLink(
		{ ...Object.fromEntries(choices), ...draft.lists },
		draft.apps,
	);

	if (!url) {
		shareStatus.textContent =
			"This link exceeds 8 KiB. Remove apps or download forge.json.";

		return;
	}

	shareLink.value = url;
	shareLink.hidden = true;
	shareStatus.textContent = "";
	try {
		await navigator.clipboard.writeText(url);
		if (shareLink.value === url) shareStatus.textContent = "Stack link copied.";
	} catch {
		if (shareLink.value !== url) return;

		shareStatus.textContent = "Clipboard unavailable. Copy the selected link.";
		shareLink.hidden = false;
		shareLink.focus();
		shareLink.select();
	}
});

function replaceDraft(draft: Draft) {
	form.reset();
	secondary.replaceChildren();
	listOrder = draft.lists;
	explicitPlatforms = draft.lists.platforms !== undefined;

	for (const field of fields.values())
		field.value = draft.values[field.name] ?? "";

	const platforms = listOrder.platforms ?? impliedPlatforms(draft.values);
	for (const box of boxes) {
		const list = box.name === "platforms" ? platforms : listOrder[box.name];
		box.checked = list?.includes(box.value) ?? false;
	}

	for (const toggle of lists)
		toggle.checked = !listOrder[toggle.dataset.default ?? ""];

	emptyApps.checked = draft.apps?.length === 0;

	for (const app of draft.apps ?? []) {
		const row = addApp();
		control("appName", row).value = app.name;
		control("webApps[].framework", row).value = app.framework;
		control("port", row).value = app.port?.toString() ?? "";

		const client = element<HTMLInputElement>('[name="client"]', row);
		client.checked = app.client ?? false;
		client.toggleAttribute("data-explicit", app.client !== undefined);
	}

	update();
}

element("#import").addEventListener("click", () => picker.click());
picker.addEventListener("change", async () => {
	const file = picker.files?.[0];
	if (!file) return;

	if (file.size > 256 * 1024) {
		picker.value = "";
		status.textContent = "Choose a JSON file of 256 KiB or less.";
		return;
	}

	let input: unknown;
	try {
		input = JSON.parse(await file.text());
	} catch {
		if (picker.files?.[0] !== file) return;

		picker.value = "";
		status.textContent = "Choose a valid JSON file.";
		return;
	}

	if (picker.files?.[0] !== file) return;

	picker.value = "";
	const result = decode(input);
	if (typeof result === "string") {
		status.textContent =
			result === "$schema"
				? 'Remove "$schema" from a copy of your config before importing it.'
				: `Cannot import "${result}". Check this field in your Forge create config.`;

		return;
	}

	replaceDraft(result);
	status.textContent = "Configuration imported.";
});

form.addEventListener("submit", (event) => event.preventDefault());
form.addEventListener("input", (event) => {
	if (event.target !== picker) update();
});

element("#reset-stack").addEventListener("click", () => {
	form.reset();
	secondary.replaceChildren();
	listOrder = {};
	explicitPlatforms = false;
	update();
});

function loadRecipe(name: string) {
	const presets: unknown = JSON.parse(
		element("#presets").dataset.configs ?? "[]",
	);

	if (!Array.isArray(presets)) return;

	const preset = presets.find((value) => record(value) && value.name === name);
	if (!preset) return;

	const draft = decode(preset);
	if (typeof draft === "string")
		status.textContent = `Cannot load this recipe. Check "${draft}".`;
	else replaceDraft(draft);
}

function loadShare() {
	if (!location.hash.startsWith("#v")) return;

	const draft = decode(readStackLink(fields));
	if (typeof draft === "string") {
		status.textContent = "Cannot open this stack link. Ask for a new link.";
		return;
	}

	replaceDraft(draft);
	history.replaceState(null, "", "/builder/");
	status.textContent = "Shared stack loaded with default names.";
}

update();

const recipe = new URLSearchParams(location.search).get("recipe");
if (recipe && !location.hash.startsWith("#v")) loadRecipe(recipe);

window.addEventListener("hashchange", loadShare);
loadShare();
