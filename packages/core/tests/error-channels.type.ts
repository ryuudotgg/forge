import type * as Effect from "effect/Effect";
import type { Apply } from "../src/apply";
import type {
	validateAdapterAgainstModule,
	validateAddonAgainstSelection,
} from "../src/authoring";
import type {
	ApplyRefused,
	BaseUnreadable,
	CommandInterrupted,
	ForgeError,
	LockfileMissing,
	ManifestMissing,
	OlderCli,
	Refusal,
	SubprocessError,
	UnknownStateVersion,
	UnsupportedRegistries,
} from "../src/errors";
import type { Planner } from "../src/planner";
import type {
	EvaluationPhaseError,
	evaluateAdapters,
	evaluateDefinitions,
} from "../src/planner-evaluation";
import type { State } from "../src/state";
import type { Subprocess } from "../src/subprocess";

type EffectErrors<Services> = {
	readonly [Key in keyof Services]: Services[Key] extends (
		...arguments_: infer _Arguments
	) => Effect.Effect<infer _Success, infer Error, infer _Requirements>
		? Error
		: never;
}[keyof Services];

type Assert<Condition extends true> = Condition;
type Equal<Left, Right> = [Left] extends [Right]
	? [Right] extends [Left]
		? true
		: false
	: false;

type ManifestReadErrors =
	| ForgeError
	| UnknownStateVersion
	| OlderCli
	| UnsupportedRegistries
	| LockfileMissing
	| ManifestMissing;

type _PlannerErrorsAreComplete = Assert<
	Equal<EffectErrors<Planner["Service"]>, ManifestReadErrors | Refusal>
>;

type _ApplyErrorsAreComplete = Assert<
	Equal<
		EffectErrors<Apply["Service"]>,
		ManifestReadErrors | ApplyRefused | CommandInterrupted
	>
>;

type _StateErrorsAreComplete = Assert<
	Equal<EffectErrors<State["Service"]>, ManifestReadErrors | BaseUnreadable>
>;

type _StateWritesOnlyThroughApply = Assert<
	Equal<
		Extract<keyof State["Service"] | keyof typeof State, `write${string}`>,
		never
	>
>;

type _SubprocessErrorsAreComplete = Assert<
	Equal<EffectErrors<Subprocess["Service"]>, SubprocessError | ForgeError>
>;

type _RegistryErrorsAreComplete = Assert<
	Equal<
		| Effect.Error<ReturnType<typeof validateAddonAgainstSelection>>
		| Effect.Error<ReturnType<typeof validateAdapterAgainstModule>>,
		ForgeError
	>
>;

type _EvaluateDefinitionsErrorsMatchEvaluationPhase = Assert<
	Equal<
		Effect.Error<ReturnType<typeof evaluateDefinitions>>,
		EvaluationPhaseError
	>
>;

type _EvaluateAdaptersErrorsMatchEvaluationPhase = Assert<
	Equal<Effect.Error<ReturnType<typeof evaluateAdapters>>, EvaluationPhaseError>
>;
