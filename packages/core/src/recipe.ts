import { RegistryError } from "./errors";

export type MarkerToken = `__${string}__`;

const markerNamePattern = /^[A-Z0-9]+(?:_[A-Z0-9]+)*$/;

const markerTokenPattern = /__[A-Z0-9]+(?:_[A-Z0-9]+)*__/g;

export interface TokenMarker {
	readonly _tag: "TokenMarker";
	readonly count: number;
}

export interface SpanMarker<Carrier extends string = string> {
	readonly _tag: "SpanMarker";
	readonly carrier: Carrier;
	readonly count: number;
}

export type RecipeMarker = TokenMarker | SpanMarker;

export type RecipeMarkers = Readonly<Record<string, RecipeMarker>>;

type NoMarkers = Readonly<Record<never, never>>;

export type CarriesOwnToken<Markers extends RecipeMarkers> = {
	readonly [Name in keyof Markers]: Markers[Name] extends SpanMarker<
		infer Carrier
	>
		? Carrier extends `${string}__${Name & string}__${string}`
			? Markers[Name]
			: SpanMarker<`${string}__${Name & string}__${string}`>
		: Markers[Name];
};

const tokenMarker: TokenMarker = { _tag: "TokenMarker", count: 1 };

export type RequiredMarkers<Markers extends RecipeMarkers> = {
	readonly [Name in keyof Markers]-?: undefined extends Markers[Name]
		? never
		: Markers[Name];
};

export const marker = {
	token: tokenMarker,
	tokens(count: number): TokenMarker {
		return { _tag: "TokenMarker", count };
	},
	span<const Carrier extends string>(
		carrier: Carrier,
		count = 1,
	): SpanMarker<Carrier> {
		return { _tag: "SpanMarker", carrier, count };
	},
};

export interface RecipeDefinition<
	Path extends string = string,
	Markers extends RecipeMarkers = RecipeMarkers,
> {
	readonly _tag: "RecipeDefinition";
	readonly path: Path;
	readonly markers: Markers;
	readonly literals: ReadonlyArray<MarkerToken>;
}

export type AnyRecipe = RecipeDefinition;

export function defineRecipe<const Path extends string>(
	path: Path,
): RecipeDefinition<Path, NoMarkers>;

export function defineRecipe<
	const Path extends string,
	const Markers extends RecipeMarkers,
>(
	path: Path,
	declared: {
		readonly markers: Markers &
			CarriesOwnToken<Markers> &
			RequiredMarkers<Markers>;
		readonly literals?: ReadonlyArray<MarkerToken>;
	},
): RecipeDefinition<Path, Markers>;

export function defineRecipe(
	path: string,
	declared?: {
		readonly markers: RecipeMarkers;
		readonly literals?: ReadonlyArray<MarkerToken>;
	},
): RecipeDefinition {
	return {
		_tag: "RecipeDefinition",
		path,
		markers: declared?.markers ?? {},
		literals: declared?.literals ?? [],
	};
}

export type MarkerValues<Markers extends RecipeMarkers> = {
	readonly [Name in keyof Markers]: string;
};

type UnionToIntersection<Union> = (
	Union extends unknown
		? (member: Union) => void
		: never
) extends (merged: infer Merged) => void
	? Merged
	: never;

export type RecipeValues<Recipe extends AnyRecipe> = UnionToIntersection<
	Recipe extends RecipeDefinition<string, infer Markers>
		? MarkerValues<Markers>
		: never
>;

type ExtraKeys<Shape, Given> = Given extends unknown
	? Exclude<keyof Given, keyof Shape>
	: never;

export type Exactly<Shape, Given> = Given & {
	readonly [Extra in ExtraKeys<Shape, Given>]?: never;
};

type RecipeSegment =
	| { readonly _tag: "Text"; readonly text: string }
	| { readonly _tag: "Marker"; readonly name: string };

interface CompiledRecipe {
	readonly recipe: AnyRecipe;
	readonly segments: ReadonlyArray<RecipeSegment>;
}

interface Occurrence {
	readonly start: number;
	readonly end: number;
	readonly name: string;
}

function markerToken(name: string): string {
	return `__${name}__`;
}

function recipeError(
	reason:
		| "recipe-marker-invalid"
		| "recipe-marker-missing"
		| "recipe-marker-count"
		| "recipe-marker-undeclared"
		| "recipe-literal-missing",
	recipe: AnyRecipe,
	token: string,
	detail?: string,
): RegistryError {
	return new RegistryError({
		reason,
		registryId: recipe.path,
		subject: `${token}:${recipe.path}`,
		template: recipe.path,
		marker: token,
		detail,
	});
}

function occurrencesOf(
	text: string,
	pattern: string,
	name: string,
): ReadonlyArray<Occurrence> {
	const found: Array<Occurrence> = [];
	for (
		let start = text.indexOf(pattern);
		start !== -1;
		start = text.indexOf(pattern, start + pattern.length)
	)
		found.push({ start, end: start + pattern.length, name });

	return found;
}

function validateDeclaration(
	recipe: AnyRecipe,
	name: string,
	declaration: RecipeMarker,
): string {
	const token = markerToken(name);
	if (!markerNamePattern.test(name))
		throw recipeError(
			"recipe-marker-invalid",
			recipe,
			token,
			"name does not match the marker grammar",
		);

	if (declaration._tag === "TokenMarker") return token;

	const carried = [...declaration.carrier.matchAll(markerTokenPattern)].map(
		(match) => match[0],
	);

	if (carried.length !== 1 || carried[0] !== token)
		throw recipeError(
			"recipe-marker-invalid",
			recipe,
			token,
			`carrier must hold ${token} and no other marker`,
		);

	return declaration.carrier;
}

function compileRecipe(recipe: AnyRecipe, text: string): CompiledRecipe {
	const occurrences = Object.entries(recipe.markers)
		.flatMap(([name, declaration]) =>
			occurrencesOf(text, validateDeclaration(recipe, name, declaration), name),
		)
		.sort((left, right) => left.start - right.start);

	for (const [index, occurrence] of occurrences.entries()) {
		const previous = occurrences[index - 1];
		if (previous !== undefined && occurrence.start < previous.end)
			throw recipeError(
				"recipe-marker-invalid",
				recipe,
				markerToken(occurrence.name),
				`overlaps ${markerToken(previous.name)}`,
			);
	}

	const literals = new Set<string>(recipe.literals);
	for (const match of text.matchAll(markerTokenPattern)) {
		const start = match.index;
		const end = start + match[0].length;
		const covered = occurrences.some(
			(occurrence) => occurrence.start <= start && end <= occurrence.end,
		);

		if (covered || literals.has(match[0])) continue;

		if (match[0].slice(2, -2) in recipe.markers)
			throw recipeError(
				"recipe-marker-invalid",
				recipe,
				match[0],
				"found outside its carrier",
			);

		throw recipeError("recipe-marker-undeclared", recipe, match[0]);
	}

	for (const [name, declaration] of Object.entries(recipe.markers)) {
		const found = occurrences.filter(
			(occurrence) => occurrence.name === name,
		).length;

		if (found === 0)
			throw recipeError("recipe-marker-missing", recipe, markerToken(name));

		if (found !== declaration.count)
			throw recipeError(
				"recipe-marker-count",
				recipe,
				markerToken(name),
				`expected ${declaration.count}, found ${found}`,
			);
	}

	for (const literal of recipe.literals) {
		const name = literal.slice(2, -2);
		if (!markerNamePattern.test(name) || name in recipe.markers)
			throw recipeError(
				"recipe-marker-invalid",
				recipe,
				literal,
				"literal must be a marker shaped token no marker declares",
			);

		if (!text.includes(literal))
			throw recipeError("recipe-literal-missing", recipe, literal);
	}

	const segments: Array<RecipeSegment> = [];

	let cursor = 0;
	for (const occurrence of occurrences) {
		if (occurrence.start > cursor)
			segments.push({
				_tag: "Text",
				text: text.slice(cursor, occurrence.start),
			});

		segments.push({ _tag: "Marker", name: occurrence.name });
		cursor = occurrence.end;
	}

	if (cursor < text.length)
		segments.push({ _tag: "Text", text: text.slice(cursor) });

	return { recipe, segments };
}

function substitute(
	compiled: CompiledRecipe,
	values: Readonly<Record<string, string | undefined>>,
): string {
	return compiled.segments
		.map((segment) => {
			if (segment._tag === "Text") return segment.text;

			const value: string | undefined = values[segment.name];
			if (value === undefined)
				throw new Error(
					`Recipe Value Missing: ${markerToken(segment.name)} in ${compiled.recipe.path}`,
				);

			return value;
		})
		.join("");
}

export function leftoverMarkers(
	text: string,
	literals: ReadonlySet<string> = new Set(),
): ReadonlyArray<string> {
	return [...text.matchAll(markerTokenPattern)]
		.map((match) => match[0])
		.filter((token) => !literals.has(token));
}

export interface TemplateFiles {
	readonly read: (path: string) => string;
	readonly list: () => ReadonlyArray<string>;
}

export interface VerifiedRecipes {
	readonly recipes: ReadonlyArray<AnyRecipe>;
	readonly literals: ReadonlySet<string>;
}

type WidenedMember<Recipe extends AnyRecipe> = Recipe extends unknown
	? string extends keyof Recipe["markers"]
		? true
		: never
	: never;

export type DeclaredRecipe<Recipe extends AnyRecipe> = [
	WidenedMember<Recipe>,
] extends [never]
	? unknown
	: { readonly recipeMarkersWidened: never };

export type RenderRecipe = <
	Recipe extends AnyRecipe,
	Values extends RecipeValues<Recipe>,
>(
	recipe: Recipe & DeclaredRecipe<Recipe>,
	values: Exactly<RecipeValues<Recipe>, Values>,
) => string;

export interface TemplateSource {
	readonly render: RenderRecipe;
	readonly renderLoose: (
		recipe: AnyRecipe,
		values: Readonly<Record<string, string | undefined>>,
	) => string;
	readonly verify: (recipes: ReadonlyArray<AnyRecipe>) => VerifiedRecipes;
}

function templateError(
	reason:
		| "recipe-duplicate"
		| "recipe-template-missing"
		| "recipe-template-unclaimed",
	path: string,
): RegistryError {
	return new RegistryError({
		reason,
		registryId: path,
		subject: path,
		template: path,
	});
}

export function templateSource(files: TemplateFiles): TemplateSource {
	const compiled = new WeakMap<AnyRecipe, CompiledRecipe>();

	const compile = (recipe: AnyRecipe): CompiledRecipe => {
		const cached = compiled.get(recipe);
		if (cached !== undefined) return cached;

		const fresh = compileRecipe(recipe, files.read(recipe.path));
		compiled.set(recipe, fresh);
		return fresh;
	};

	const renderLoose = (
		recipe: AnyRecipe,
		values: Readonly<Record<string, string | undefined>>,
	): string => substitute(compile(recipe), values);

	return {
		render: (recipe, values) => renderLoose(recipe, values),
		renderLoose,
		verify: (recipes) => {
			const present = new Set(files.list());
			const claimed = new Map<string, AnyRecipe>();
			const fresh = new Map<AnyRecipe, CompiledRecipe>();
			for (const recipe of recipes) {
				const existing = claimed.get(recipe.path);
				if (existing !== undefined && existing !== recipe)
					throw templateError("recipe-duplicate", recipe.path);

				if (!present.has(recipe.path))
					throw templateError("recipe-template-missing", recipe.path);

				claimed.set(recipe.path, recipe);
				fresh.set(recipe, compileRecipe(recipe, files.read(recipe.path)));
			}

			const unclaimed = [...present].sort().find((path) => !claimed.has(path));
			if (unclaimed !== undefined)
				throw templateError("recipe-template-unclaimed", unclaimed);

			for (const [recipe, recompiled] of fresh)
				compiled.set(recipe, recompiled);

			return {
				recipes: [...claimed.values()],
				literals: new Set(
					[...claimed.values()].flatMap((recipe) => recipe.literals),
				),
			};
		},
	};
}
