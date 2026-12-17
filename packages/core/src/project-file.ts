import { Effect } from "effect";
import { addonBytes } from "./addon-files";
import { ForgeError } from "./errors";

export function projectPath(path: string) {
	return (
		!/[:\\\p{Cc}]/u.test(path) &&
		path.split("/").every((part) => part && part !== "." && part !== "..")
	);
}

export const readText = Effect.fn("Project.readText")(function* (
	root: string,
	path: string,
	kind: "state" | "addon" = "state",
) {
	if (!projectPath(path))
		return yield* new ForgeError({
			path,
			message: "Use a project-relative path.",
		});

	const bytes = yield* addonBytes(root, path, kind);
	if (!bytes) return undefined;

	return yield* Effect.try({
		try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
		catch: () => new ForgeError({ path, message: "Use a UTF-8 file." }),
	});
});
