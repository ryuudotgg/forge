import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import "./global.css";

export const metadata = {
	title: { default: "Forge Docs", template: "%s | Forge Docs" },
	metadataBase: new URL("https://forge.ryuu.gg"),
};

export default function Layout({ children }: { children: ReactNode }) {
	return (
		<html lang="en" suppressHydrationWarning>
			<body className="flex min-h-screen flex-col">
				<a
					className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-100 focus:rounded-md focus:bg-fd-background focus:px-4 focus:py-2 focus:shadow-md"
					href="#nd-page"
				>
					Skip to content
				</a>
				<Providers>{children}</Providers>
			</body>
		</html>
	);
}
