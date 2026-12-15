import {
	defineAddon,
	leafTextFile,
	projectTarget,
	vscodePaths,
} from "@ryuugg/core";
import { type ForgeConfig, hasAddon } from "../config";
import { toolingFor } from "../linters/tooling";
import { catalogued } from "../registry/types";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import { toolingRecipes } from "./templates";

export function vscodeFiles(config: ForgeConfig) {
	const editor = toolingFor(config)?.editor;
	const editorSettings = editor
		? [
				`  "editor.defaultFormatter": "${editor.formatter}",`,
				...Object.entries(editor.proseOverrides).map(
					([language, formatter]) =>
						`  "[${language}]": { "editor.defaultFormatter": "${formatter}" },`,
				),
				"",
			].join("\n")
		: "";

	return {
		[vscodePaths.settings]: templates.render(
			toolingRecipes["vscode/settings.json"],
			{
				EDITOR_SETTINGS: editorSettings,
				FIX_ALL_SETTING: editor
					? `  "editor.codeActionsOnSave": { "${editor.fixAllAction}": "explicit" },\n`
					: "",
			},
		),
		[vscodePaths.extensions]: templates.render(
			toolingRecipes["vscode/extensions.json"],
			{
				LINTER_EXTENSION: editor ? `    "${editor.extension}",\n` : "",
			},
		),
	};
}

const vscode = defineAddon<ResolvedForgeConfig, "vscode">({
	id: "vscode",
	name: "VS Code",
	version: "0.1.0",
	category: "tooling",
	exclusive: false,
	targetMode: "single",
	when: (config) => hasAddon(config, "vscode"),
	contribute: ({ config }) => {
		return Object.entries(vscodeFiles(config)).map(([path, content]) =>
			leafTextFile(projectTarget(), path, content),
		);
	},
});

export default catalogued(vscode, {
	description: "Adds .vscode/settings.json and extensions recommendations.",
	keywords: ["editor", "tooling", "vscode"],
	summary: "Configure VS Code workspace.",
});
