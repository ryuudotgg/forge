import { notFound } from "next/navigation";
import { docsLlms, source } from "@/lib/source";

export const dynamic = "force-static";
export function generateStaticParams() {
	return source
		.getPages()
		.map((page) => ({ slug: [...page.slugs, "content.md"] }));
}

export async function GET(
	_request: Request,
	{ params }: { params: Promise<{ slug: string[] }> },
) {
	const { slug } = await params;
	const page = source.getPage(slug.slice(0, -1));
	if (!page || slug.at(-1) !== "content.md") notFound();

	return new Response(await docsLlms.page(page), {
		headers: { "Content-Type": "text/markdown" },
	});
}
