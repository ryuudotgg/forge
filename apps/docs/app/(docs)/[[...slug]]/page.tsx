import {
	DocsBody,
	DocsDescription,
	DocsPage,
	DocsTitle,
	MarkdownCopyButton,
	ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page";
import mdx, { createRelativeLink } from "fumadocs-ui/mdx";
import { notFound } from "next/navigation";
import { Version } from "@/components/version";
import { reference } from "@/lib/cli";
import { markdownUrl, pageUrl, source } from "@/lib/source";
import { StackBuilder } from "@/src/builder-page";

interface Props {
	params: Promise<{ slug?: string[] }>;
}

export function generateStaticParams() {
	return source.generateParams();
}

export async function generateMetadata({ params }: Props) {
	const page = source.getPage((await params).slug);
	if (!page) notFound();

	return {
		title: page.data.title,
		description: page.data.description,
		alternates: { canonical: pageUrl(page) },
	};
}

export default async function Page({ params }: Props) {
	const page = source.getPage((await params).slug);
	if (!page) notFound();

	const MDX = page.data.body;
	const markdown = markdownUrl(page);
	return (
		<DocsPage
			full={page.data.full}
			tabIndex={-1}
			tableOfContentPopover={{ enabled: !page.data.full }}
			toc={page.data.toc}
		>
			<DocsTitle className="font-serif">{page.data.title}</DocsTitle>
			<DocsDescription className="mb-0">
				{page.data.description}
			</DocsDescription>
			<div className="flex flex-wrap items-center gap-2 border-b pb-6">
				<MarkdownCopyButton markdownUrl={markdown} />
				<ViewOptionsPopover
					githubUrl={`https://github.com/ryuudotgg/forge/blob/main/apps/docs/content/docs/${page.path}`}
					markdownUrl={markdown}
				/>
				<Version />
			</div>
			<DocsBody>
				<MDX
					components={{
						...mdx,
						a: createRelativeLink(source, page),
						StackBuilder: () => <StackBuilder reference={reference} />,
					}}
				/>
			</DocsBody>
		</DocsPage>
	);
}
