import { realpath, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { expect, it } from "vitest";
import { withTempDir, writeText } from "./harness";
import { nodeServices } from "./layers";

it("resolves links and preserves filesystem errors for missing and invalid paths", async () => {
	await withTempDir("real-path", async (root) => {
		const file = join(root, "file");
		const link = join(root, "link");
		await writeText(file, "file");
		await symlink(file, link);

		const fs = await Effect.runPromise(
			FileSystem.FileSystem.pipe(Effect.provide(nodeServices)),
		);

		expect(await Effect.runPromise(fs.realPath(link))).toBe(
			await realpath(file),
		);

		const upper = join(root, "FILE");
		if (await Effect.runPromise(fs.exists(upper)))
			expect(await Effect.runPromise(fs.realPath(upper))).toBe(
				await realpath(file),
			);

		const missing = join(root, "missing");
		const failure = await Effect.runPromise(Effect.flip(fs.realPath(missing)));
		expect(failure.reason).toMatchObject({
			_tag: "NotFound",
			method: "realPath",
			pathOrDescriptor: missing,
		});

		const invalid = await Effect.runPromise(
			Effect.flip(fs.realPath(join(file, "child"))),
		);

		expect(invalid.reason._tag).toBe("BadResource");
	});
});
