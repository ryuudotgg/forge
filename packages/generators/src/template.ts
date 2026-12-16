import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { type TemplateSource, templateSource } from "@ryuugg/core";

const __filename = fileURLToPath(import.meta.url);

const PKG_ROOT = join(dirname(__filename), "..");
const TEMPLATE_DIR = join(PKG_ROOT, "templates");

function templatePaths(directory: string): ReadonlyArray<string> {
	return readdirSync(directory, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name !== ".DS_Store")
		.map((entry) =>
			relative(directory, join(entry.parentPath, entry.name))
				.split(sep)
				.join("/"),
		);
}

export function templatesAt(directory: string): TemplateSource {
	return templateSource({
		read: (path) => readFileSync(join(directory, path), "utf-8"),
		list: () => templatePaths(directory),
	});
}

export const templates = templatesAt(TEMPLATE_DIR);

export function stringContent(value: string) {
	return JSON.stringify(value).slice(1, -1);
}

export function markupText(value: string) {
	return value.replace(
		/[&<>{}]/g,
		(character) => `&#${character.charCodeAt(0)};`,
	);
}

export function projectHeading(name: string) {
	const open = '      <h1 className="text-4xl font-bold tracking-tight">';
	const text = markupText(name);
	const inline = `${open}${text}</h1>`;
	return inline.length <= 80 ? inline : `${open}\n        ${text}\n      </h1>`;
}
