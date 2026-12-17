import { rehypeCodeDefaultOptions } from "fumadocs-core/mdx-plugins";
import { llms, loader } from "fumadocs-core/source";
import { metaSchema, pageSchema } from "fumadocs-core/source/schema";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { defineDocs } from "fumadocs-mdx/macro";
import { remarkForge } from "./remark-forge";

const docs = defineDocs({
	dir: "content/docs",
	meta: { schema: metaSchema },
	docs: {
		schema: pageSchema,
		mdxOptions: applyMdxPreset({
			remarkNpmOptions: false,
			remarkPlugins: (plugins) => [remarkForge, ...plugins],
			rehypeCodeOptions: { ...rehypeCodeDefaultOptions, engine: "oniguruma" },
		}),
		postprocess: { includeProcessedMarkdown: true },
	},
});

export const source = loader({
	baseUrl: "/",
	source: docs.toFumadocsSource(),
});

export function markdownUrl(page: { slugs: string[] }) {
	return ["/llms.mdx", ...page.slugs, "content.md"].join("/");
}

export function pageUrl(page: { url: string }) {
	return page.url === "/" ? page.url : `${page.url}/`;
}

export const docsLlms = llms(source, {
	renderPage: async (page) => {
		const content = (await page.data.getText("processed"))
			.trim()
			.replace(
				"<StackBuilder />",
				"[Open Stack Builder](https://forge.ryuu.gg/builder/)",
			);

		return `# ${page.data.title} (${pageUrl(page)})\n\n${page.data.description}\n\n${content}`;
	},
});
