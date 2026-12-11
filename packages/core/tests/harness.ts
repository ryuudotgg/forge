import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Effect, Schema } from "effect";
import { formatJson } from "../src/format/json";
import {
	encodeManifest,
	type Lockfile,
	LockfileSchema,
	type Manifest,
} from "../src/state-format";

export async function withTempDir<T>(
	name: string,
	run: (directory: string) => Promise<T>,
) {
	const directory = await mkdtemp(join(tmpdir(), `forge-${name}-`));
	try {
		return await run(directory);
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
}

export async function writeText(path: string, content: string) {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, content, "utf-8");
}

export async function hashContent(content: string) {
	const buffer = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(content),
	);

	return Array.from(new Uint8Array(buffer))
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

export async function writeJson(path: string, value: unknown) {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, `${JSON.stringify(value, null, "\t")}\n`, "utf-8");
}

export async function readJson<T>(path: string): Promise<T> {
	return JSON.parse(await readFile(path, "utf-8")) as T;
}

export async function readLockfile(projectRoot: string): Promise<Lockfile> {
	return Schema.decodeUnknownSync(LockfileSchema)(
		JSON.parse(await readFile(join(projectRoot, ".forge/lock.json"), "utf-8")),
	);
}

export function seedManifest(projectRoot: string, manifest: Manifest) {
	return Effect.promise(() =>
		writeText(
			join(projectRoot, ".forge/manifest.json"),
			formatJson(encodeManifest(manifest), { compact: false }),
		),
	);
}

export function seedLockfile(projectRoot: string, lockfile: Lockfile) {
	return Effect.promise(() =>
		writeText(
			join(projectRoot, ".forge/lock.json"),
			formatJson(Schema.encodeSync(LockfileSchema)(lockfile), {
				compact: false,
			}),
		),
	);
}

export function seedBase(projectRoot: string, hash: string, content: string) {
	return Effect.promise(async () => {
		if ((await hashContent(content)) !== hash)
			throw new Error(`Seed Base Hash Mismatch: ${hash}`);

		await writeText(join(projectRoot, ".forge/bases", hash), content);
	});
}
