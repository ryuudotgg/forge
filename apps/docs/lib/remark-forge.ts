import type {
	BlockContent,
	Code,
	Heading,
	Paragraph,
	Root,
	TableRow,
} from "mdast";
import type {} from "mdast-util-mdx-jsx";
import { visit } from "unist-util-visit";
import { recipes } from "../src/recipes";
import { reference } from "./cli";

function heading(id: string, value: string, depth: 2 | 3 = 2): Heading {
	return {
		type: "heading",
		depth,
		data: { hProperties: { id } },
		children: [{ type: "text", value }],
	};
}

function paragraph(value: string): Paragraph {
	return { type: "paragraph", children: [{ type: "text", value }] };
}

function flags(entries: typeof reference.globals): BlockContent[] {
	if (!entries.length) return [];

	function row(label: string, description: string, header = false): TableRow {
		return {
			type: "tableRow",
			children: [
				{
					type: "tableCell",
					children: [{ type: header ? "text" : "inlineCode", value: label }],
				},
				{ type: "tableCell", children: [{ type: "text", value: description }] },
			],
		};
	}

	return [
		{
			type: "table",
			children: [
				row("Option", "Description", true),
				...entries.map(({ label, description }) => row(label, description)),
			],
		},
	];
}

function commands(): BlockContent[] {
	return [
		heading("global", "Global Options"),
		...flags(reference.globals),
		...reference.commands.flatMap((command) => [
			heading(command.name, command.label),
			paragraph(command.description),
			...flags(command.flags),
		]),
	];
}

function keys(): BlockContent[] {
	return reference.keys.flatMap((key) => {
		const type = key.enabled ? key.type : `${key.type} (announced)`;
		const nodes: BlockContent[] = [
			heading(key.name, key.name),
			paragraph([type, key.description].filter(Boolean).join(" · ")),
		];

		if (key.choices.length)
			nodes.push({
				type: "list",
				ordered: false,
				spread: false,
				children: key.choices.map(({ value, available }) => ({
					type: "listItem",
					spread: false,
					children: [
						{
							type: "paragraph",
							children: [
								{ type: "inlineCode", value },
								{ type: "text", value: available ? "" : " (announced)" },
							],
						},
					],
				})),
			});

		return nodes;
	});
}

function catalog(): BlockContent[] {
	const groups = Map.groupBy(reference.entries, (entry) => entry.kind);
	return [...groups].flatMap(([kind, entries]) => [
		heading(
			`group-${kind}`,
			`${kind.charAt(0).toUpperCase()}${kind.slice(1)}s`,
		),
		...entries.flatMap((entry) => [
			heading(entry.id, entry.kind === "template" ? entry.id : entry.name, 3),
			paragraph(
				`${entry.id} · ${entry.kind} · ${entry.available ? "Available" : "Announced"}`,
			),
			paragraph(entry.summary),
		]),
	]);
}

function recipe(name: string): BlockContent[] {
	const preset = recipes.find((item) => item.config.name === name);
	if (!preset) throw new Error(`Unknown Recipe: ${name}`);

	const code = (lang: string, value: string, meta?: string): Code => ({
		type: "code",
		lang,
		value,
		meta,
	});

	return [
		code("json", JSON.stringify(preset.config, null, 2), 'title="forge.json"'),
		code(
			"sh",
			`pnpm dlx @ryuugg/forge@${reference.version} create --config forge.json --no-install --no-git --json`,
		),
		code(
			"text",
			preset.layout.map((path) => `${name}/${path}`).join("\n"),
			'title="Generated directories"',
		),
		code("sh", `cd ${name}\npnpm install\npnpm dev`),
	];
}

export function remarkForge() {
	return (tree: Root) => {
		visit(tree, "mdxJsxFlowElement", (node, index, parent) => {
			if (!parent || index === undefined) return;

			let content: BlockContent[];
			switch (node.name) {
				case "Commands":
					content = commands();
					break;

				case "ConfigKeys":
					content = keys();
					break;

				case "Catalog":
					content = catalog();
					break;

				case "Recipe": {
					const attr = node.attributes.find(
						(a) => a.type === "mdxJsxAttribute" && a.name === "name",
					);

					if (
						attr?.type !== "mdxJsxAttribute" ||
						typeof attr.value !== "string"
					)
						throw new Error(
							"Missing Recipe Name: set the name attribute on <Recipe>.",
						);

					content = recipe(attr.value);
					break;
				}

				default:
					return;
			}

			parent.children.splice(index, 1, ...content);
			return index + content.length;
		});

		visit(tree, "code", (node) => {
			node.value = node.value
				.replaceAll(
					"@ryuugg/forge@VERSION",
					`@ryuugg/forge@${reference.version}`,
				)
				.trimEnd();
		});
	};
}
