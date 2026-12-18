import { posix } from "node:path";
import { parseEnv } from "node:util";
import { Effect } from "effect";
import { descriptorLimitLabel } from "../addon-descriptor";
import { ForgeError } from "../errors";
import { readText } from "../project-file";

export const doctorEnvironment = Effect.fn("Doctor.environment")(function* (
	root: string,
	file?: string,
) {
	if (file === undefined) return process.env;

	const invalid = new ForgeError({
		message: `Pass --env-file a readable file of at most ${descriptorLimitLabel} inside the project without symlinks or parent paths.`,
	});

	if (file.split("/").includes("..")) return yield* invalid;

	const text = yield* readText(root, posix.normalize(file), "addon").pipe(
		Effect.mapError(() => invalid),
	);

	if (text === undefined) return yield* invalid;

	const values = yield* Effect.try({
		try: () => parseEnv(text),
		catch: () => invalid,
	});

	return { ...values, ...process.env };
});
