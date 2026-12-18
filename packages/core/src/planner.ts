import { Context, Effect, FileSystem, Layer } from "effect";
import type {
	DefinitionRegistry,
	FileUpdate,
	PlannedStarterGroup,
} from "./authoring";
import { CommandProbe } from "./command";
import { ConfigStore, type DiscoveredModule } from "./config";
import { assemble } from "./planner/assemble";
import { evaluate } from "./planner/evaluate";
import { render } from "./planner/render";
import { scopeUpdate, validateSelection } from "./planner/scope";
import { select } from "./planner/select";
import { target } from "./planner/target";
import type { DirectoryMove } from "./relocation";
import { type RenderBucket, Renderer } from "./renderer";
import { State } from "./state";
import type { InstallRecord, Lockfile, Manifest } from "./state-format";

interface PlanIntentCreate<ConfigValue> {
	readonly _tag: "Create";
	readonly commandVersions: Readonly<Record<string, string>>;
	readonly config: ConfigValue;
}

interface PlanIntentInstalled<ConfigValue> {
	readonly _tag: "Installed";
	readonly commandVersions: Readonly<Record<string, string>>;
	readonly config: ConfigValue;
	readonly installs: ReadonlyArray<InstallRecord>;
}

export type PlanIntent<ConfigValue> =
	PlanIntentCreate<ConfigValue> | PlanIntentInstalled<ConfigValue>;

export interface PlannedFile {
	readonly packageKeys?: ReadonlySet<string>;
	readonly artifactId: string;
	readonly content: string;
	readonly definitionIds: ReadonlyArray<string>;
	readonly kind: "file" | "surface";
	readonly path: string;
	readonly update?: FileUpdate;
	readonly group?: PlannedStarterGroup;
	readonly target: RenderBucket;
	readonly targetKey: string;
}

export interface ProjectPlan {
	readonly scoped?: boolean;
	readonly baseContents?: Readonly<Record<string, string>>;
	readonly catalogPaths?: ReadonlyArray<string>;
	readonly directoryMoves?: ReadonlyArray<DirectoryMove>;
	readonly generatedRemovals?: ReadonlyArray<string>;
	readonly lockfile: Lockfile;
	readonly manifest: Manifest;
	readonly removalRootRelocations?: Readonly<Record<string, string>>;
	readonly removals: ReadonlyArray<string>;
	readonly removedRoots?: ReadonlyArray<string>;
	readonly writes: ReadonlyArray<PlannedFile>;
}

export interface TemplateAddition {
	readonly framework: string;
	readonly root: string;
}

export interface InstalledPlanningSeed {
	readonly only?: ReadonlySet<string>;
	readonly directoryMoves?: ReadonlyArray<DirectoryMove>;
	readonly generatedRemovals?: ProjectPlan["generatedRemovals"];
	readonly additions?: ReadonlyArray<TemplateAddition>;
	readonly modules: ReadonlyArray<DiscoveredModule>;
	readonly records: Manifest["modules"];
	readonly removalRootRelocations?: ProjectPlan["removalRootRelocations"];
	readonly removedRoots?: ProjectPlan["removedRoots"];
}

const plan = Effect.fn("Planner.plan")(function* <
	Input extends Record<string, unknown>,
	ConfigValue extends Input,
>(
	projectRoot: string,
	registry: DefinitionRegistry<ConfigValue, Input>,
	intent: PlanIntent<Input>,
	seed?: InstalledPlanningSeed,
) {
	const selected = yield* select(projectRoot, registry, intent, seed);
	if (seed?.only) yield* validateSelection(selected, seed.only);

	const evaluated = yield* evaluate(selected);
	const targeted = yield* target(selected, evaluated);

	const rendered = yield* render(selected, targeted);
	const result = yield* assemble(selected, targeted, rendered);
	if (seed?.only === undefined) return result;

	const scoped: ProjectPlan = yield* scopeUpdate(
		selected,
		result,
		seed.only,
		rendered.inputs,
	);

	return scoped;
});

const makePlanner = Effect.gen(function* () {
	const services = Context.make(CommandProbe, yield* CommandProbe).pipe(
		Context.add(ConfigStore, yield* ConfigStore),
		Context.add(Renderer, yield* Renderer),
		Context.add(State, yield* State),
		Context.add(FileSystem.FileSystem, yield* FileSystem.FileSystem),
	);

	const planCreate = Effect.fn("Planner.planCreate")(function* <
		Input extends Record<string, unknown>,
		ConfigValue extends Input,
	>(
		projectRoot: string,
		config: NoInfer<Input>,
		registry: DefinitionRegistry<ConfigValue, Input>,
		commandVersions: Readonly<Record<string, string>>,
	) {
		return yield* plan(projectRoot, registry, {
			_tag: "Create",
			commandVersions,
			config,
		}).pipe(Effect.provide(services));
	});

	const planInstalled = Effect.fn("Planner.planInstalled")(function* <
		Input extends Record<string, unknown>,
		ConfigValue extends Input,
	>(
		projectRoot: string,
		config: NoInfer<Input>,
		installs: ReadonlyArray<InstallRecord>,
		registry: DefinitionRegistry<ConfigValue, Input>,
		commandVersions: Readonly<Record<string, string>>,
		seed?: InstalledPlanningSeed,
	) {
		return yield* plan(
			projectRoot,
			registry,
			{
				_tag: "Installed",
				commandVersions,
				config,
				installs,
			},
			seed,
		).pipe(Effect.provide(services));
	});

	return { planCreate, planInstalled };
});

type PlannerService = Effect.Success<typeof makePlanner>;

export class Planner extends Context.Service<Planner, PlannerService>()(
	"Planner",
) {
	static readonly Default = Layer.effect(Planner, makePlanner);
}
