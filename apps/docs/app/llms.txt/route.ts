import { markdownUrl, source } from "@/lib/source";

export const dynamic = "force-static";
export function GET() {
	const pages = source
		.getPages()
		.map(
			(page) =>
				`- [${page.data.title}](https://forge.ryuu.gg${markdownUrl(page)}) ${page.data.description}`,
		);

	return new Response(`# Forge Docs\n\n${pages.join("\n")}\n`);
}
