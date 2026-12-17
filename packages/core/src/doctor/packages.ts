import { basename, dirname, join, relative } from "node:path";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
import { intersects, satisfies, subset, valid, validRange } from "semver";
import { parse } from "yaml";
import { addonFile } from "../addon-files";
import {
	type PackageManagerId,
	packageManagers,
	runtimes,
} from "../environment";
import { readText } from "../project-file";
import { type Finding, finding } from "./finding";

const versions = Schema.Record(Schema.String, Schema.String);
const section = Schema.optional(versions);
const Installed = Schema.Struct({
	version: Schema.optional(Schema.String),
	peerDependencies: section,
	peerDependenciesMeta: Schema.optional(
		Schema.Record(
			Schema.String,
			Schema.Struct({ optional: Schema.optional(Schema.Boolean) }),
		),
	),
});

const decodeInstalled = Schema.decodeOption(Schema.fromJsonString(Installed));
const Package = Schema.Struct({
	...Installed.fields,
	engines: section,
	packageManager: Schema.optional(Schema.String),
	dependencies: section,
	devDependencies: section,
	optionalDependencies: section,
});

type Package = typeof Package.Type;
const decodePackage = Schema.decodeOption(Schema.fromJsonString(Package));
const catalogs = Schema.Struct({
	catalog: section,
	catalogs: Schema.optional(Schema.Record(Schema.String, versions)),
});

const lockfiles = {
	pnpm: ["pnpm-lock.yaml"],
	npm: ["package-lock.json", "npm-shrinkwrap.json"],
	yarn: ["yarn.lock"],
	bun: ["bun.lock", "bun.lockb"],
};

function unknownVersion(path: string, name: string) {
	return finding(
		"unverified",
		path,
		`Forge couldn't verify compatibility for ${name}.`,
		"Check the installed version and its required range.",
	);
}

function rangeLabel(range: string | undefined, fallback: string) {
	return range && validRange(range) && /^[0-9vXx.<>= |*~^-]+$/.test(range)
		? range
		: fallback;
}

const checkTools = Effect.fn("Doctor.checkTools")(function* (
	root: string,
	pkg: Package,
	manager: PackageManagerId,
) {
	const findings: Finding[] = [];
	const path = "package.json";

	const [name, version] = pkg.packageManager?.split("@") ?? [];
	const engines = pkg.engines?.[manager];
	const options = { includePrerelease: true };
	const floor = `>=${packageManagers[manager].minimumMajor}`;
	const wanted = rangeLabel(engines, floor);
	const mismatch = (file: string) =>
		finding(
			"manager-mismatch",
			file,
			"The package manager settings disagree with the Forge configuration.",
			`Set packageManager to a ${manager} version matching ${wanted} and use only its lockfile.`,
		);

	if (
		name !== manager ||
		(version &&
			valid(version) &&
			(!satisfies(version, floor, options) ||
				(engines &&
					validRange(engines) &&
					!satisfies(version, engines, options))))
	)
		findings.push(mismatch(path));
	else if (!valid(version) || (engines && !validRange(engines)))
		findings.push(unknownVersion(path, manager));

	for (const [other, files] of Object.entries(lockfiles)) {
		if (other === manager) continue;

		for (const file of files)
			if (
				yield* addonFile(root, file, "state").pipe(
					Effect.catch(() => Effect.undefined),
				)
			)
				findings.push(mismatch(file));
	}

	const pin = yield* readText(root, ".nvmrc").pipe(
		Effect.orElseSucceed(() => ""),
	);

	const node = pin?.replace(/#.*/gm, "").trim();
	const range = pkg.engines?.node;
	const minimum = runtimes.node.minimumMajor;
	const required = rangeLabel(range, `>=${minimum}`);
	const unsupported = (file: string) =>
		finding(
			"unsupported-node",
			file,
			file === path
				? `Node.js ${process.versions.node} doesn't satisfy engines.node.`
				: "The .nvmrc version conflicts with the Node.js requirements.",
			`Use Node.js ${required} and align .nvmrc with engines.node (Forge requires Node.js ${minimum} or later).`,
		);

	if (range !== undefined)
		if (!validRange(range)) findings.push(unknownVersion(path, "Node.js"));
		else if (!satisfies(process.versions.node, range, options))
			findings.push(unsupported(path));

	if (node !== undefined)
		if (!node || !validRange(node))
			findings.push(unknownVersion(".nvmrc", "Node.js"));
		else if (
			!intersects(node, `>=${minimum}`, options) ||
			(range && validRange(range) && !intersects(node, range, options))
		)
			findings.push(unsupported(".nvmrc"));

	return findings;
});

const readCatalogs = Effect.fn("Doctor.catalogs")(function* (root: string) {
	const text = yield* readText(root, "pnpm-workspace.yaml").pipe(
		Effect.mapError(() => "Use a readable UTF-8 file without symlinks."),
	);

	if (!text) return {};

	const invalid =
		"Check the YAML syntax and dependency ranges in the catalogs.";

	const data = yield* Effect.try({
		try: (): unknown => parse(text, { logLevel: "silent" }),
		catch: () => invalid,
	});

	return yield* Schema.decodeUnknownEffect(catalogs)(data).pipe(
		Effect.mapError(() => invalid),
	);
});

function resolveSpec(
	catalog: typeof catalogs.Type,
	name: string,
	spec: string,
) {
	if (!spec.startsWith("catalog:")) return spec;

	const group = spec.slice("catalog:".length);
	return !group || group === "default"
		? (catalog.catalog ?? catalog.catalogs?.default)?.[name]
		: catalog.catalogs?.[group]?.[name];
}

const packageName = /^(?:@[\w.-]+\/)?[\w-][\w.-]*$/;
const installed = Effect.fn("Doctor.installed")(function* (
	root: string,
	from: string,
	name: string,
) {
	const fs = yield* FileSystem.FileSystem;
	for (let dir = dirname(from); ; dir = dirname(dir)) {
		if (basename(dir) === ".pnpm") return undefined;

		const path = join(dir, "node_modules", name, "package.json");
		const real = yield* fs.realPath(join(root, path)).pipe(Effect.result);
		if (Result.isSuccess(real)) {
			const local = relative(root, real.success);
			if (local.startsWith("../") || basename(local) !== "package.json")
				return null;

			const text = yield* readText(root, local).pipe(
				Effect.catch(() => Effect.undefined),
			);

			const pkg = Option.getOrUndefined(decodeInstalled(text ?? ""));
			return pkg ? { path: local, pkg } : null;
		}

		if (real.failure.reason._tag !== "NotFound") return null;
		if (dir === ".") return undefined;
	}
});

function compatibility(
	actual: string | undefined,
	required: string | undefined,
	includePrerelease: boolean,
) {
	const options = { includePrerelease };
	if (
		!actual ||
		!required ||
		!validRange(actual, options) ||
		!validRange(required, options)
	)
		return "unknown";

	if (valid(actual))
		return satisfies(actual, required, options) ? "compatible" : "incompatible";

	if (subset(actual, required, options)) return "compatible";

	return intersects(actual, required, options) ? "unknown" : "incompatible";
}

const checkPeers = Effect.fn("Doctor.checkPeers")(function* (
	root: string,
	path: string,
	pkg: Package,
	catalog: typeof catalogs.Type,
	manager: PackageManagerId,
) {
	const findings: Finding[] = [];
	const unknown = new Set<string>();
	const dependencies = {
		...pkg.devDependencies,
		...pkg.dependencies,
		...pkg.optionalDependencies,
	};

	const consumers: {
		path: string;
		pkg: typeof Installed.Type;
		name: string;
	}[] = [{ path, pkg, name: "this package" }];

	for (const name of Object.keys(dependencies)) {
		if (!packageName.test(name)) {
			unknown.add("a dependency");
			continue;
		}

		const dep = yield* installed(root, path, name);
		if (dep === null) unknown.add(name);
		else if (dep?.pkg.peerDependencies) consumers.push({ ...dep, name });
	}

	for (const consumer of consumers)
		for (const [name, spec] of Object.entries(
			consumer.pkg.peerDependencies ?? {},
		)) {
			if (!packageName.test(name)) {
				unknown.add("a peer dependency");
				continue;
			}

			const optional = consumer.pkg.peerDependenciesMeta?.[name]?.optional;
			const peer = yield* installed(root, consumer.path, name);
			if (optional && peer === undefined) continue;

			const declared = Object.hasOwn(dependencies, name)
				? dependencies[name]
				: undefined;

			const actual =
				peer === undefined && declared
					? resolveSpec(catalog, name, declared)
					: peer?.pkg.version;

			const required = resolveSpec(catalog, name, spec);
			const verdict = compatibility(actual, required, manager === "pnpm");
			if (verdict === "unknown") unknown.add(name);
			if (verdict === "incompatible")
				findings.push(
					finding(
						"incompatible-peer",
						path,
						`${name} doesn't meet the ${optional ? "optional " : ""}peer requirement of ${consumer.name}.`,
						`Choose a compatible version of ${name} and reinstall dependencies.`,
						optional ? "warning" : "error",
					),
				);
		}

	return [
		...findings,
		...Array.from(unknown, (name) => unknownVersion(path, name)),
	];
});

export const doctorPackages = Effect.fn("Doctor.packages")(function* (
	root: string,
	paths: ReadonlySet<string>,
	manager: PackageManagerId,
) {
	const findings: Finding[] = [];

	let catalog: typeof catalogs.Type = {};
	if (manager === "pnpm") {
		const result = yield* readCatalogs(root).pipe(Effect.result);
		if (Result.isSuccess(result)) catalog = result.success;
		else
			findings.push(
				finding(
					"invalid-config",
					"pnpm-workspace.yaml",
					"Forge can't read the workspace catalogs.",
					result.failure,
				),
			);
	}

	const packages = new Set([
		"package.json",
		...[...paths].filter((path) => path.endsWith("/package.json")),
	]);

	for (const path of packages) {
		const text = yield* readText(root, path).pipe(
			Effect.catch(() => Effect.undefined),
		);

		const pkg = Option.getOrUndefined(decodePackage(text ?? ""));
		if (!pkg) {
			findings.push(
				finding(
					"invalid-config",
					path,
					"Forge can't read the package settings.",
					"Restore a valid package.json with string dependency ranges.",
				),
			);

			continue;
		}

		if (path === "package.json")
			findings.push(...(yield* checkTools(root, pkg, manager)));

		findings.push(...(yield* checkPeers(root, path, pkg, catalog, manager)));
	}

	return findings;
});
