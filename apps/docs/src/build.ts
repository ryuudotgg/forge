import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Cause, Effect, Exit, FileSystem, Runtime } from "effect";
import { ChildProcess } from "effect/process";
import { readReference } from "./reference.ts";
import { verifyExamples } from "./registry.ts";

const {
	values: { release, integrity, dev },
} = parseArgs({
	options: {
		dev: { type: "boolean" },
		release: { type: "string" },
		integrity: { type: "string" },
	},
});

const app = join(import.meta.dirname, "..");

function cliInput(bin: string) {
	function forge(...args: string[]) {
		return stripVTControlCharacters(
			execFileSync(process.execPath, [bin, ...args], { encoding: "utf8" }),
		).trim();
	}

	return JSON.stringify({
		version: forge("--version"),
		help: forge("--help"),
		schema: forge("schema"),
		catalog: forge("list", "--json"),
		preview: !release,
	});
}

const load = Effect.gen(function* () {
	if (dev && (release !== undefined || integrity !== undefined))
		throw new Error(
			"Conflicting Build Options: use --dev without --release or --integrity.",
		);

	if (release === undefined && integrity === undefined) {
		if (!process.env.TURBO_HASH)
			execFileSync("pnpm", ["--filter", "@ryuugg/forge...", "build"], {
				stdio: "inherit",
			});

		return {
			input: cliInput(join(app, "../../packages/cli/dist/index.mjs")),
			bytes: undefined,
		};
	}

	if (!release || !integrity)
		throw new Error("Release Inputs Missing: pass --release and --integrity.");

	const fs = yield* FileSystem.FileSystem;
	const bytes = Buffer.from(yield* fs.readFile(release));
	if (
		integrity !==
		`sha512-${createHash("sha512").update(bytes).digest("base64")}`
	)
		throw new Error("Release Integrity Mismatch: check the published tarball.");

	const directory = yield* fs.makeTempDirectoryScoped();
	execFileSync("tar", ["-xzf", "-", "-C", directory], { input: bytes });
	return {
		input: cliInput(join(directory, "package/dist/index.mjs")),
		bytes,
	};
});

const compile = Effect.fn("compile")(function* (
	inputFile: string,
	version: string,
) {
	const next = yield* ChildProcess.make(
		process.execPath,
		[
			fileURLToPath(import.meta.resolve("next/dist/bin/next")),
			dev ? "dev" : "build",
		],
		{
			cwd: app,
			extendEnv: true,
			env: {
				FORGE_DOCS_INPUT: inputFile,
				FORGE_DOCS_VERSION: version,
				NEXT_TELEMETRY_DISABLED: "1",
			},
			stdin: "inherit",
			stdout: "inherit",
			stderr: "inherit",
		},
	);

	const code = yield* next.exitCode;
	if (code !== 0) throw new Error(`Next Failed: exit code ${code}`);
});

const lockExport = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const cache = join(app, ".cache");
	yield* fs.makeDirectory(cache, { recursive: true });

	const lock = join(cache, "export.lock");
	yield* Effect.acquireRelease(
		fs
			.makeDirectory(lock)
			.pipe(
				Effect.mapError((error) =>
					error.reason._tag === "AlreadyExists"
						? new Error(
								`Docs Export Busy: wait for the other build. If it stopped, remove ${lock}.`,
							)
						: error,
				),
			),
		() => fs.remove(lock).pipe(Effect.orDie),
	);
});

// Next can emit its font hint before or after the title. A release retry needs identical bytes.
const orderHead = Effect.fn("orderHead")(function* (root: string) {
	const fs = yield* FileSystem.FileSystem;
	const paths = yield* fs.readDirectory(root, { recursive: true });
	const hint = '<meta name="next-size-adjust" content=""/>';
	for (const file of paths) {
		if (!file.endsWith(".html")) continue;

		const path = join(root, file);
		const html = yield* fs.readFileString(path);
		if (html.includes(hint))
			yield* fs.writeFileString(
				path,
				html.replace(hint, "").replace("</head>", `${hint}</head>`),
			);
	}
});

function example(guide: string, anchor: string) {
	const section = guide
		.split(/^## /m)
		.find((part) => part.split("\n")[0]?.endsWith(`[#${anchor}]`));

	const command = section
		?.split("\n")
		.find((line) => line.startsWith("pnpm dlx "));

	if (!command) throw new Error(`Missing Getting Started Command: #${anchor}`);

	return command;
}

const build = Effect.gen(function* () {
	if (!dev) yield* lockExport;

	const { input, bytes } = yield* Effect.scoped(load);
	const { version } = readReference(input);

	const fs = yield* FileSystem.FileSystem;
	const assets = join(app, "public/recipes");
	yield* fs.makeDirectory(assets, { recursive: true });

	const archives = ["portal-vite.tar.gz", "studio-0.1.1.tar.gz"];
	for (const file of yield* fs.readDirectory(assets))
		if (file.endsWith(".tar.gz") && !archives.includes(file))
			yield* fs.remove(join(assets, file));

	for (const file of archives)
		yield* fs.copyFile(join(app, "tests/fixtures", file), join(assets, file));

	const inputFile = join(yield* fs.makeTempDirectoryScoped(), "reference.json");
	yield* fs.writeFileString(inputFile, input);

	const output = join(app, "out");
	if (!dev) yield* fs.remove(output, { recursive: true, force: true });

	yield* compile(inputFile, version);
	if (dev) return;

	yield* orderHead(output);

	for (const family of ["geist", "noto-serif"]) {
		const license = import.meta.resolve(
			`@fontsource-variable/${family}/LICENSE`,
		);

		yield* fs.copyFile(
			fileURLToPath(license),
			join(output, `${family}-license.txt`),
		);
	}

	if (bytes) {
		const guide = yield* fs.readFileString(
			join(output, "llms.mdx/getting-started/content.md"),
		);

		yield* Effect.promise(async () => {
			const { verifyBuilder } = await import("./verify-builder.ts");
			await verifyExamples(
				version,
				example(guide, "create"),
				example(guide, "check"),
				(version, root, env) => verifyBuilder(version, root, env, output),
				bytes,
			);
		});
	}

	const destination = join(app, "dist");
	yield* fs.remove(destination, { recursive: true, force: true });
	yield* fs.copy(output, destination);
});

NodeRuntime.runMain(
	build.pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
	{
		disableErrorReporting: true,
		teardown(exit, done) {
			if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
				console.error(Cause.pretty(exit.cause));

			Runtime.defaultTeardown(exit, done);
		},
	},
);
