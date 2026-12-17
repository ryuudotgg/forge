"use client";

import { useSearchContext } from "fumadocs-ui/contexts/search";
import { RootProvider } from "fumadocs-ui/provider/next";
import Link from "next/link";
import { type ComponentProps, type ReactNode, useEffect } from "react";
import SearchDialog from "./search";

function DocsLink({ href, ...props }: ComponentProps<"a">) {
	return href ? (
		<Link {...props} href={href} prefetch={false} />
	) : (
		<a {...props} />
	);
}

function SearchShortcut() {
	const { setOpenSearch } = useSearchContext();
	useEffect(() => {
		function open(event: KeyboardEvent) {
			if (
				event.key !== "/" ||
				event.metaKey ||
				event.ctrlKey ||
				event.altKey ||
				event.defaultPrevented
			)
				return;

			if (
				event.target instanceof HTMLElement &&
				(event.target.isContentEditable ||
					event.target.closest("input,textarea,select"))
			)
				return;

			event.preventDefault();
			setOpenSearch(true);
		}

		window.addEventListener("keydown", open);
		document.body.dataset.searchReady = "true";
		return () => {
			window.removeEventListener("keydown", open);
			delete document.body.dataset.searchReady;
		};
	}, [setOpenSearch]);

	return null;
}

export function Providers({ children }: { children: ReactNode }) {
	return (
		<RootProvider components={{ Link: DocsLink }} search={{ SearchDialog }}>
			<SearchShortcut />
			{children}
		</RootProvider>
	);
}
