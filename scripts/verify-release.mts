import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	appendFileSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const registry = "https://registry.npmjs.org";
const name = "@ryuugg/forge";
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const interval = 15_000;
const requestTimeout = 120_000;

interface Runtime {
	request: (url: string, options: RequestInit) => Promise<Response>;
	now: () => number;
	wait: (ms: number) => Promise<void>;
}

class Pending extends Error {}

function networkFailure(error: unknown): never {
	if (error instanceof TypeError || error instanceof DOMException)
		throw new Pending(error.message);

	throw error;
}

function parseJson(text: string, source: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw new SyntaxError(`Invalid JSON: could not parse ${source}.`);
	}
}

function field(value: unknown, key: string): unknown {
	return value && typeof value === "object"
		? Reflect.get(value, key)
		: undefined;
}

function checkIdentity(value: unknown, version: string, source: string) {
	if (field(value, "name") !== name || field(value, "version") !== version)
		throw new Error(
			`Package Mismatch: expected ${name}@${version} in ${source}.`,
		);
}

function checkCli(bytes: Buffer, version: string, remaining: () => number) {
	const cwd = mkdtempSync(join(tmpdir(), "forge-release-"));
	try {
		const archive = { cwd, env: { PATH: process.env.PATH }, input: bytes };
		const listing = execFileSync("tar", ["-tvzf", "-"], {
			...archive,
			encoding: "utf8",
			timeout: remaining(),
		});

		if (
			listing
				.trimEnd()
				.split("\n")
				.some((line) => !/^[-d]/.test(line))
		)
			throw new Error("Invalid Tarball: expected only files and directories.");

		execFileSync("tar", ["-xzf", "-"], { ...archive, timeout: remaining() });

		const manifest = parseJson(
			readFileSync(join(cwd, "package/package.json"), "utf8"),
			"the packed package.json",
		);

		checkIdentity(manifest, version, "the tarball");

		const bin = field(manifest, "bin");
		const entry = typeof bin === "string" ? bin : field(bin, "forge");
		if (entry !== "./dist/index.mjs" && entry !== "dist/index.mjs")
			throw new Error("Invalid Binary: expected forge to run dist/index.mjs.");

		const executable = join(cwd, "package", entry);
		if (
			!readFileSync(executable, "utf8").startsWith(
				'#!/bin/sh\n\':\' //; exec node -- "$0" "$@"\n',
			)
		)
			throw new Error(
				"Invalid Launcher: expected the Forge launcher to pass arguments directly to the CLI.",
			);

		function run(flag: string) {
			return execFileSync(process.execPath, [executable, flag], {
				cwd,
				encoding: "utf8",
				env: { HOME: cwd, NO_COLOR: "1", DO_NOT_TRACK: "true" },
				timeout: remaining(),
				killSignal: "SIGKILL",
			}).trim();
		}

		if (run("--version") !== `We're on Forge v${version}`)
			throw new Error(`CLI Version Mismatch: expected Forge v${version}.`);

		if (!run("--help").includes("Usage: forge "))
			throw new Error("CLI Help Missing: expected usage for forge.");
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
}

export async function verifyRelease(
	version: string,
	{ request, now, wait }: Runtime = {
		request: fetch,
		now: Date.now,
		wait: sleep,
	},
) {
	if (!stable.test(version))
		throw new Error("Invalid Release: pass a stable version such as 0.2.1.");

	const deadline = now() + 600_000;
	function remaining(evidence: string) {
		const ms = deadline - now();
		if (ms <= 0)
			throw new Error(
				`Verification Expired: waiting for ${evidence}. Check the public package at https://www.npmjs.com/package/${name}/v/${version} and rerun only the Verify Release job.`,
			);

		return ms;
	}

	async function read<T>(
		url: string,
		label: string,
		decode: (bytes: Buffer) => T,
	) {
		let evidence = label;
		while (true) {
			const retryAt = now() + interval;
			const timeout = Math.min(requestTimeout, remaining(evidence));
			try {
				const response = await request(url, {
					credentials: "omit",
					redirect: "manual",
					signal: AbortSignal.timeout(timeout),
				}).catch(networkFailure);

				if (!response.ok) {
					await response.body?.cancel();
					const status = response.status;
					if ([404, 408, 429].includes(status) || status >= 500)
						throw new Pending(`HTTP ${status}`);

					throw new Error(
						`Registry Refused: ${label} returned HTTP ${status}.`,
					);
				}

				const bytes = Buffer.from(
					await response.arrayBuffer().catch(networkFailure),
				);

				remaining(label);
				return decode(bytes);
			} catch (error) {
				if (!(error instanceof Pending)) throw error;

				evidence = `${label} (${error.message})`;
				const delay = Math.min(retryAt - now(), remaining(evidence));
				if (delay > 0) await wait(delay);
			}
		}
	}

	const tarball = `${registry}/${name}/-/forge-${version}.tgz`;
	const integrity = await read(
		`${registry}/@ryuugg%2fforge/${version}`,
		"version metadata",
		(bytes) => {
			const metadata = parseJson(bytes.toString(), "version metadata");
			checkIdentity(metadata, version, "registry metadata");

			const dist = field(metadata, "dist");
			if (field(dist, "tarball") !== tarball)
				throw new Error(`Tarball Mismatch: expected ${tarball}.`);

			const digest = field(dist, "integrity");
			if (
				typeof digest !== "string" ||
				!/^sha512-[A-Za-z0-9+/]{86}==$/.test(digest)
			)
				throw new Error("Invalid Integrity: expected a SHA-512 digest.");

			return digest;
		},
	);

	const bytes = await read(tarball, "the public tarball", (bytes) => bytes);
	if (
		integrity !==
		`sha512-${createHash("sha512").update(bytes).digest("base64")}`
	)
		throw new Error(
			`Integrity Mismatch: SHA-512 failed for ${name}@${version}.`,
		);

	try {
		checkCli(bytes, version, () => remaining("the packaged CLI"));
	} catch (error) {
		remaining("the packaged CLI");
		throw error;
	}

	const latest = await read(
		`${registry}/-/package/@ryuugg%2fforge/dist-tags`,
		`latest at ${version} or newer`,
		(bytes) => {
			const tag = field(parseJson(bytes.toString(), "npm dist-tags"), "latest");
			if (
				typeof tag !== "string" ||
				!stable.test(tag) ||
				tag.localeCompare(version, "en", { numeric: true }) < 0
			)
				throw new Pending(`found ${tag ?? "no tag"}`);

			return tag;
		},
	);

	return { version, latest, bytes, integrity };
}

if (import.meta.main) {
	try {
		const { version, latest, bytes, integrity } = await verifyRelease(
			process.argv[2] ?? "",
		);

		if (process.argv[3] === "--docs") {
			const output = process.env.GITHUB_OUTPUT;
			if (!output) throw new Error("Missing Output: set GITHUB_OUTPUT.");

			writeFileSync("forge.tgz", bytes);
			appendFileSync(output, `version=${version}\nintegrity=${integrity}\n`);
		}

		console.log(`Verified ${name}@${version} (SHA-512, --version, --help).`);
		console.log(`latest: ${latest}`);
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	}
}
