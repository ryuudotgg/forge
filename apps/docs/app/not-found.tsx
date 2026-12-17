import Link from "next/link";
import { Version } from "@/components/version";

export default function NotFound() {
	return (
		<main className="m-auto max-w-lg p-8" id="nd-page" tabIndex={-1}>
			<Version />
			<h1 className="my-4 font-serif text-3xl font-semibold">Page Not Found</h1>
			<p className="mb-6 text-fd-muted-foreground">
				Check the address or press / to search for a command or guide.
			</p>
			<Link className="underline underline-offset-4" href="/">
				Back to Forge Docs
			</Link>
		</main>
	);
}
