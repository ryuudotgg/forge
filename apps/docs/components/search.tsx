"use client";

import { useDocsSearch } from "fumadocs-core/search/client";
import { staticClient } from "fumadocs-core/search/client/orama-static";
import {
	SearchDialog,
	SearchDialogClose,
	SearchDialogContent,
	SearchDialogHeader,
	SearchDialogIcon,
	SearchDialogInput,
	SearchDialogList,
	SearchDialogOverlay,
	type SharedProps,
} from "fumadocs-ui/components/dialog/search";
import { useMemo } from "react";

export default function DocsSearchDialog(props: SharedProps) {
	const client = useMemo(
		() => staticClient({ from: "/search.json", search: { limit: undefined } }),
		[],
	);

	const { search, setSearch, query } = useDocsSearch({ client });
	return (
		<SearchDialog
			isLoading={query.isLoading}
			onSearchChange={setSearch}
			search={search}
			{...props}
		>
			<SearchDialogOverlay className="data-open:animate-none data-closed:animate-none" />
			<SearchDialogContent className="data-open:animate-none data-closed:animate-none">
				<SearchDialogHeader>
					<SearchDialogIcon />
					<SearchDialogInput />
					<SearchDialogClose />
				</SearchDialogHeader>
				<SearchDialogList
					className="transition-none"
					items={query.data !== "empty" ? query.data : null}
				/>
			</SearchDialogContent>
		</SearchDialog>
	);
}
