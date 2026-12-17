import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { ReactNode } from "react";
import { source } from "@/lib/source";

export default function Layout({ children }: { children: ReactNode }) {
	const title = (
		<span className="flex items-center gap-2 font-serif text-lg font-semibold">
			<svg
				aria-hidden="true"
				fill="currentColor"
				height="23"
				viewBox="0 0 32 32"
				width="23"
			>
				<path d="m2 9 14-7 14 7-14 7zm0 7 5-2.5 9 4.5 9-4.5 5 2.5-14 7zm0 7 5-2.5 9 4.5 9-4.5 5 2.5-14 7z" />
			</svg>
			Forge
		</span>
	);

	return (
		<DocsLayout
			githubUrl="https://github.com/ryuudotgg/forge"
			nav={{ title }}
			tree={source.getPageTree()}
		>
			{children}
		</DocsLayout>
	);
}
