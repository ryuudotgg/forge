import { Schema } from "effect";

export const FilePath = Schema.String.pipe(Schema.brand("FilePath"));
export type FilePath = typeof FilePath.Type;

export const filePath = Schema.decodeSync(FilePath);

export interface Dependency {
	readonly name: string;
	readonly version: string;
	readonly type: "dependencies" | "devDependencies" | "peerDependencies";
	readonly catalog?: string;
}

export const catalogModes = ["flat", "scoped", "none"] as const;

export type CatalogMode = (typeof catalogModes)[number];

export function isCatalogMode(value: unknown): value is CatalogMode {
	return catalogModes.some((mode) => mode === value);
}

export interface DependencyFormat {
	readonly catalogs: CatalogMode;
	readonly useWorkspaceProtocol: boolean;
}

export const defaultDependencyFormat: DependencyFormat = {
	catalogs: "flat",
	useWorkspaceProtocol: true,
};

export function catalogNameFor(
	dependency: Dependency,
	mode: CatalogMode,
): string | undefined {
	if (mode === "none" || dependency.catalog === undefined) return undefined;
	return mode === "flat" ? "" : dependency.catalog;
}

export function dependencyValue(
	dependency: Dependency,
	format: DependencyFormat,
): string {
	const catalog = catalogNameFor(dependency, format.catalogs);
	if (catalog !== undefined) return `catalog:${catalog}`;

	if (
		!format.useWorkspaceProtocol &&
		dependency.version.startsWith("workspace:")
	)
		return "*";

	return dependency.version;
}
