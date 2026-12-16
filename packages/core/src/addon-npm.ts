import { createHash } from "node:crypto";
import { Effect, Schema } from "effect";
import { unpackAddon } from "./addon-archive";
import { addonIdentity, decodeAddon } from "./addon-descriptor";
import { addonError } from "./addon-files";
import { ForgeError } from "./errors";

const registry = "https://registry.npmjs.org";
const archiveLimit = 5 * 1024 * 1024;
const metadataLimit = 1024 * 1024;
const Identity = Schema.Struct(addonIdentity);
const Metadata = Schema.Struct({
	...addonIdentity,
	dist: Schema.Struct({ integrity: Schema.String, tarball: Schema.String }),
});

async function download(url: string, limit: number, signal: AbortSignal) {
	const response = await fetch(url, {
		credentials: "omit",
		redirect: "error",
		signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
	});

	if (!response.ok || !response.body) {
		await response.body?.cancel();
		throw addonError(
			url,
			response.status === 404
				? "npm returned HTTP 404. Check the package name and version."
				: `npm returned HTTP ${response.status}. Try again later.`,
		);
	}

	const oversized = addonError(
		url,
		`The npm download exceeds ${limit / 1024 / 1024} MiB.`,
	);

	if (Number(response.headers.get("content-length")) > limit) {
		await response.body.cancel();
		throw oversized;
	}

	const reader = response.body.getReader();
	const chunks = [];

	let length = 0;
	while (true) {
		const chunk = await reader.read();
		if (chunk.done) break;

		length += chunk.value.byteLength;
		if (length > limit) {
			await reader.cancel();
			throw oversized;
		}

		chunks.push(chunk.value);
	}

	return Buffer.concat(chunks, length);
}

const fetchBytes = Effect.fn("Addon.download")(function* (
	url: string,
	limit: number,
) {
	return yield* Effect.tryPromise({
		try: (signal) => download(url, limit, signal),
		catch: (error) =>
			error instanceof ForgeError
				? error
				: addonError(url, "Forge couldn't reach the public npm registry."),
	});
});

export const readNpmAddon = Effect.fn("Addon.npm")(function* (source: string) {
	const split = source.lastIndexOf("@");
	const pin = {
		name: source.slice(4, split),
		version: source.slice(split + 1),
	};

	if (!Schema.is(Identity)(pin))
		return yield* addonError(
			source,
			"Pin a scoped npm addon to an exact version, such as npm:@acme/guide@1.0.0.",
		);

	const { name, version } = pin;
	const mismatch = addonError(
		source,
		"The package name or version doesn't match the requested npm addon.",
	);

	const matches = (value: typeof pin) =>
		value.name === name && value.version === version;

	const metadata = yield* fetchBytes(
		`${registry}/${name.replaceAll("/", "%2f")}/${version}`,
		metadataLimit,
	);

	const release = yield* Schema.decodeEffect(Schema.fromJsonString(Metadata))(
		metadata.toString("utf8"),
	).pipe(
		Effect.mapError(() =>
			addonError(
				source,
				"The npm release metadata is invalid or missing integrity.",
			),
		),
	);

	if (!matches(release)) return yield* mismatch;

	const tarball = `${registry}/${name}/-/${name.split("/")[1]}-${version}.tgz`;
	if (release.dist.tarball !== tarball)
		return yield* addonError(
			source,
			"Use the package archive from the public npm registry.",
		);

	const archive = yield* fetchBytes(tarball, archiveLimit);
	if (
		release.dist.integrity !==
		`sha512-${createHash("sha512").update(archive).digest("base64")}`
	)
		return yield* addonError(
			source,
			"The archive doesn't match npm's SHA-512 integrity value.",
		);

	const { descriptor, manifest } = yield* unpackAddon(archive, source);
	const pkg = yield* Schema.decodeEffect(Schema.fromJsonString(Identity))(
		manifest.toString("utf8"),
	).pipe(Effect.mapError(() => mismatch));

	const addon = yield* decodeAddon(descriptor, source, "npm");
	if (!matches(pkg) || !matches(addon.record)) return yield* mismatch;

	return addon;
});
