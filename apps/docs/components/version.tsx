import { reference } from "@/lib/cli";

export function Version() {
	return (
		<>
			<span className="version">{`v${reference.version}${reference.preview ? " Preview" : ""}`}</span>
			{reference.preview && (
				<p className="preview w-full text-sm text-fd-muted-foreground">
					This preview uses the local CLI. Commands with <code>pnpm dlx</code>{" "}
					require a published version.
				</p>
			)}
		</>
	);
}
