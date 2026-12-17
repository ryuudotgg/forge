import {
	type App,
	type Draft,
	exportDraft,
	impliedPlatforms,
	projectSlug,
	validateDraft,
} from "./builder-config.ts";
import { readStackLink, record, stackLink } from "./builder-link.ts";

export interface Framework {
	value: string;
	label: string;
}

export interface BuilderMemory {
	listOrder: Draft["lists"];
	explicitPlatforms: boolean;
}

export interface BuilderOptions {
	presets: readonly unknown[];
	frameworks: readonly Framework[];
	memory: BuilderMemory;
}

type Control = HTMLInputElement | HTMLSelectElement;

function isControl(node: unknown): node is Control {
	return node instanceof HTMLInputElement || node instanceof HTMLSelectElement;
}

function element<T extends Element>(
	root: ParentNode,
	selector: string,
	type: new () => T,
) {
	const node = root.querySelector(selector);
	if (!(node instanceof type))
		throw new Error(`Missing Builder Control: ${selector}`);

	return node;
}

function all<T extends Element>(
	root: ParentNode,
	selector: string,
	type: new () => T,
) {
	return Array.from(root.querySelectorAll(selector)).filter(
		(node): node is T => node instanceof type,
	);
}

function control(root: ParentNode, name: string) {
	const node = root.querySelector(`[name="${name}"]`);
	if (!isControl(node)) throw new Error(`Missing Builder Control: ${name}`);
	return node;
}

function tag<K extends keyof HTMLElementTagNameMap>(
	name: K,
	...children: (Node | string)[]
) {
	const node = document.createElement(name);
	node.append(...children);
	return node;
}

export function mountBuilder(
	form: HTMLFormElement,
	{ presets, frameworks, memory }: BuilderOptions,
) {
	const controller = new AbortController();
	const { signal } = controller;

	const secondary = element(form, "#secondary", HTMLElement);
	const add = element(form, "#add-app", HTMLButtonElement);
	const emptyApps = element(form, "#empty-apps", HTMLInputElement);

	const command = element(form, "#export code[data-version]", HTMLElement);
	const copy = element(form, "#export .terminal button", HTMLButtonElement);
	const download = element(form, "#download", HTMLButtonElement);

	const share = element(form, "#share", HTMLButtonElement);
	const shareStatus = element(form, "#share-status", HTMLElement);
	const shareLink = element(form, "#share-link", HTMLInputElement);

	const feedback = document.createElement("small");
	feedback.className = "field-error";
	feedback.setAttribute("aria-hidden", "true");

	const preview = element(form, "#export details pre", HTMLElement);
	const issue = element(form, "#issue", HTMLElement);
	const save = element(form, "#save", HTMLElement);
	const flags = new Set(command.dataset.flags?.split(" "));
	const version = command.dataset.version ?? "";
	if (!version)
		throw new Error("Missing Builder Version: check the CLI reference.");

	const lists = all(form, "[data-default]", HTMLInputElement);

	const fields = new Map<string, Control>();
	for (const node of form.querySelectorAll("input:not([type]),select"))
		if (isControl(node) && !secondary.contains(node))
			fields.set(node.name, node);

	const boxes = all(
		form,
		'input[type="checkbox"][name]',
		HTMLInputElement,
	).filter((box) => !secondary.contains(box));

	const picker = element(form, "#config-file", HTMLInputElement);
	const status = element(form, "#import-status", HTMLElement);
	let copied: ReturnType<typeof setTimeout> | undefined;

	function option(name: string, value: string | undefined) {
		const select = fields.get(name);
		if (select instanceof HTMLSelectElement)
			return Array.from(select.options).find((item) => item.value === value);
	}

	function initial(name: string) {
		const select = fields.get(name);
		const value =
			select instanceof HTMLSelectElement
				? Array.from(select.options).find((item) => item.defaultSelected)?.value
				: undefined;

		if (value === undefined)
			throw new Error(`Missing Builder Default: ${name}`);

		return value;
	}

	function effective(draft: Draft) {
		const values = { ...draft.values };
		const platforms = draft.lists.platforms ?? impliedPlatforms(values);
		for (const key of platforms) values[key] ??= initial(key);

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
			limit: Number(control(form, "name").dataset.limit),
			slug: control(form, "slug").dataset,
			app: control(form, "webName").dataset,
			web: option("web", values.web)?.dataset.slots?.split(" ") ?? [],
			backend:
				option("backend", values.backend)?.dataset.slots?.split(" ") ?? [],
			nativeHosts:
				option(
					"nativeStyleFramework",
					values.nativeStyleFramework,
				)?.dataset.hosts?.split(" ") ?? [],
		};
	}

	function syncControls() {
		const platforms = new FormData(form).getAll("platforms");
		for (const key of ["web", "webName", "mobile"])
			control(form, key).disabled = !platforms.includes(
				key === "webName" ? "web" : key,
			);

		add.disabled = control(form, "web").disabled;
		emptyApps.disabled =
			secondary.childElementCount > 0 || (add.disabled && !emptyApps.checked);

		for (const toggle of lists)
			for (const input of all(
				form,
				`[name="${toggle.dataset.default}"]`,
				HTMLInputElement,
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
			const previous = memory.listOrder[key] ?? [];
			return [
				...previous.filter((id) => current.includes(id)),
				...current.filter((id) => !previous.includes(id)),
			];
		}

		const chosen: Record<string, string[]> = {};
		const platforms = ordered("platforms");
		const implied = impliedPlatforms(values);
		if (
			memory.explicitPlatforms ||
			platforms.length !== implied.length ||
			platforms.some((key) => !implied.includes(key))
		)
			chosen.platforms = platforms;

		for (const toggle of lists) {
			const key = toggle.dataset.default;
			if (key && !toggle.checked) chosen[key] = ordered(key);
		}

		const apps = all(secondary, "fieldset", HTMLFieldSetElement).map((row) => {
			const port = element(row, '[name="port"]', HTMLInputElement);
			const client = element(row, '[name="client"]', HTMLInputElement);
			return {
				name: control(row, "appName").value.trim(),
				framework: control(row, "webApps[].framework").value,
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

	function validate(input: Draft) {
		const draft = effective(input);
		return validateDraft(draft, factsFor(draft.values));
	}

	function update(message = "") {
		picker.value = "";
		status.textContent = message;
		syncControls();
		const draft = readDraft();
		memory.listOrder = draft.lists;

		const scope = projectSlug(draft.values);
		element(form, '[name="path"]', HTMLInputElement).placeholder = scope
			? `./${scope}`
			: "Project directory";

		const problem = validate(draft);
		const output = problem ? undefined : exportDraft(draft, flags, version);

		copy.disabled = download.disabled = share.disabled = !output;
		shareStatus.textContent = "";
		shareLink.hidden = true;
		shareLink.value = "";

		clearTimeout(copied);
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
			"index" in problem && typeof problem.index === "number"
				? problem.index
				: 0;

		const field =
			form.querySelector(`[name="${problem.field}-group"]`) ??
			form.querySelectorAll(`[name="${problem.field}"]`)[Math.max(index, 0)];

		field?.setAttribute("aria-invalid", "true");
		field?.setAttribute("aria-describedby", "issue");
		feedback.textContent = problem.message;
		const group = field?.closest("fieldset[name]") ?? field?.closest("label");

		group?.append(feedback);
	}

	function appRow() {
		const name = tag("input");
		name.name = "appName";
		name.required = true;

		const framework = tag(
			"select",
			...frameworks.map(({ value, label }) => new Option(label, value)),
		);

		framework.name = "webApps[].framework";
		const select = tag("span", framework);
		select.className = "select";

		const port = tag("input");
		port.name = "port";
		port.type = "number";

		port.min = "1";
		port.max = "65535";
		port.placeholder = "Automatic";

		const hint = tag("span", "(optional)");
		hint.className = "hint";

		const client = tag("input");
		client.name = "client";
		client.type = "checkbox";

		const fields = tag(
			"div",
			tag("label", tag("span", "App name"), name),
			tag("label", tag("span", "Framework"), select),
			tag("label", tag("span", "Port ", hint), port),
			tag("label", client, tag("span", "API client")),
		);

		fields.className = "fields";
		const remove = tag("button", "Remove app");
		remove.type = "button";
		remove.className = "quiet";

		return tag("fieldset", tag("legend", "Secondary Web App"), fields, remove);
	}

	function addApp() {
		emptyApps.checked = false;
		const row = appRow();
		secondary.append(row);
		return row;
	}

	function readApp(value: unknown, index: number): App | string {
		const path = `webApps[${index}]`;
		if (!record(value)) return path;

		for (const key of Object.keys(value))
			if (!["name", "framework", "client", "port"].includes(key))
				return `${path}.${key}`;

		const { name, framework, client, port } = value;
		if (typeof name !== "string" || name !== name.trim()) return `${path}.name`;
		if (
			typeof framework !== "string" ||
			!framework ||
			!option("web", framework)
		)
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

				if (field instanceof HTMLSelectElement && !option(key, value))
					return key;

				draft.values[key] = value;
				continue;
			}

			const choices = boxes.filter((box) => box.name === key);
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

	function replaceDraft(draft: Draft) {
		form.reset();
		secondary.replaceChildren();
		memory.listOrder = draft.lists;
		memory.explicitPlatforms = draft.lists.platforms !== undefined;

		for (const field of fields.values())
			field.value = draft.values[field.name] ?? "";

		const platforms =
			memory.listOrder.platforms ?? impliedPlatforms(draft.values);

		for (const box of boxes) {
			const list =
				box.name === "platforms" ? platforms : memory.listOrder[box.name];

			box.checked = list?.includes(box.value) ?? false;
		}

		for (const toggle of lists)
			toggle.checked = !memory.listOrder[toggle.dataset.default ?? ""];

		emptyApps.checked = draft.apps?.length === 0;

		for (const app of draft.apps ?? []) {
			const row = addApp();
			control(row, "appName").value = app.name;
			control(row, "webApps[].framework").value = app.framework;
			control(row, "port").value = app.port?.toString() ?? "";

			const client = element(row, '[name="client"]', HTMLInputElement);
			client.checked = app.client ?? false;
			client.toggleAttribute("data-explicit", app.client !== undefined);
		}

		update();
	}

	function loadRecipe(name: string) {
		const preset = presets.find(
			(value) => record(value) && value.name === name,
		);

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
		history.replaceState(history.state, "", location.pathname);
		status.textContent = "Shared stack loaded with default names.";
	}

	add.addEventListener(
		"click",
		() => {
			control(addApp(), "appName").focus();
			update();
		},
		{ signal },
	);

	secondary.addEventListener(
		"click",
		(event) => {
			const row =
				event.target instanceof Element
					? event.target.closest("button")?.closest("fieldset")
					: undefined;

			if (!row) return;

			row.remove();
			emptyApps.checked = !secondary.childElementCount;
			add.focus();
			update();
		},
		{ signal },
	);

	copy.addEventListener(
		"click",
		async () => {
			try {
				await navigator.clipboard.writeText(command.textContent);
				if (signal.aborted) return;
				copy.textContent = "Copied";
			} catch {
				if (signal.aborted) return;
				getSelection()?.selectAllChildren(command);
				copy.textContent = "Copy selection";
			}

			clearTimeout(copied);
			copied = setTimeout(() => {
				copy.textContent = "Copy";
			}, 2000);
		},
		{ signal },
	);

	download.addEventListener(
		"click",
		() => {
			const url = URL.createObjectURL(
				new Blob([preview.textContent], { type: "application/json" }),
			);

			const link = document.createElement("a");
			link.href = url;
			link.download = "forge.json";
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		},
		{ signal },
	);

	share.addEventListener(
		"click",
		async () => {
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

				if (!signal.aborted && shareLink.value === url)
					shareStatus.textContent = "Stack link copied.";
			} catch {
				if (signal.aborted || shareLink.value !== url) return;

				shareStatus.textContent =
					"Clipboard unavailable. Copy the selected link.";

				shareLink.hidden = false;
				shareLink.focus();
				shareLink.select();
			}
		},
		{ signal },
	);

	element(form, "#import", HTMLButtonElement).addEventListener(
		"click",
		() => picker.click(),
		{ signal },
	);

	picker.addEventListener(
		"change",
		async () => {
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
				if (signal.aborted || picker.files?.[0] !== file) return;

				picker.value = "";
				status.textContent = "Choose a valid JSON file.";
				return;
			}

			if (signal.aborted || picker.files?.[0] !== file) return;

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
		},
		{ signal },
	);

	form.addEventListener("submit", (event) => event.preventDefault(), {
		signal,
	});

	form.addEventListener(
		"input",
		(event) => {
			if (event.target !== picker) update();
		},
		{ signal },
	);

	element(form, "#reset-stack", HTMLButtonElement).addEventListener(
		"click",
		() => {
			form.reset();
			secondary.replaceChildren();
			memory.listOrder = {};
			memory.explicitPlatforms = false;
			update();
		},
		{ signal },
	);

	window.addEventListener("hashchange", loadShare, { signal });

	update(status.textContent);

	const recipe = new URLSearchParams(location.search).get("recipe");
	if (recipe && !location.hash.startsWith("#v")) loadRecipe(recipe);

	loadShare();
	form.dataset.ready = "true";

	return () => {
		controller.abort();
		clearTimeout(copied);
		feedback.remove();
		form.removeAttribute("data-ready");
	};
}
