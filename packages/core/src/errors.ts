import { PlatformError, Schema } from "effect";

function formatCause(cause: unknown) {
	return cause instanceof PlatformError.PlatformError
		? String(cause.reason)
		: String(cause);
}

const optionalCause = Schema.optional(Schema.Defect());

export class Refusal extends Schema.TaggedError<Refusal>()("Refusal", {
	message: Schema.String,
}) {}

const GeneratorErrorReason = Schema.Literals([
	"refused",
	"definition-failed",
	"api-host-required",
	"framework-template-required",
	"framework-not-supported",
	"framework-not-supported-yet",
	"selected-template-not-supported",
	"required-slots-missing",
	"command-version-probe-failed",
	"command-version-missing",
]);

const GeneratorErrorFields = Schema.Struct({
	generatorId: Schema.String,
	reason: GeneratorErrorReason,
	generatorName: Schema.optional(Schema.String),
	frameworkName: Schema.optional(Schema.String),
	missingSlots: Schema.optional(Schema.Array(Schema.String)),
	command: Schema.optional(Schema.String),
	detail: Schema.optional(Schema.String),
	cause: optionalCause,
});

type GeneratorErrorPayload = typeof GeneratorErrorFields.Type;

const generatorRequiredFields = {
	refused: ["detail"],
	"definition-failed": ["detail"],
	"api-host-required": ["generatorName", "frameworkName"],
	"framework-template-required": ["generatorName"],
	"framework-not-supported": ["generatorName", "frameworkName"],
	"framework-not-supported-yet": ["generatorName", "frameworkName"],
	"selected-template-not-supported": ["generatorName", "frameworkName"],
	"required-slots-missing": ["generatorName", "frameworkName", "missingSlots"],
	"command-version-probe-failed": ["command", "detail"],
	"command-version-missing": ["command"],
} satisfies Record<
	typeof GeneratorErrorReason.Type,
	ReadonlyArray<keyof GeneratorErrorPayload>
>;

const ValidGeneratorErrorFields = GeneratorErrorFields.pipe(
	Schema.check(
		Schema.makeFilter((payload) =>
			generatorRequiredFields[payload.reason].every(
				(key) => payload[key] !== undefined,
			),
		),
	),
);

export class GeneratorError extends Schema.TaggedError<GeneratorError>()(
	"GeneratorError",
	ValidGeneratorErrorFields,
) {
	override get message() {
		return generatorMessages[this.reason](this);
	}
}

const generatorMessages = {
	refused: (error: GeneratorError) => error.detail ?? "",
	"definition-failed": (error: GeneratorError) =>
		`Definition Failed: ${error.detail ?? ""}`,
	"api-host-required": (error: GeneratorError) =>
		`${error.generatorName ?? ""} needs a backend. ${error.frameworkName ?? ""} can't host it; add a backend framework.`,
	"framework-template-required": (error: GeneratorError) =>
		`${error.generatorName ?? ""} requires a web framework template.`,
	"framework-not-supported": (error: GeneratorError) =>
		`${error.generatorName ?? ""} does not support ${error.frameworkName ?? ""}.`,
	"framework-not-supported-yet": (error: GeneratorError) =>
		`${error.generatorName ?? ""} does not support ${error.frameworkName ?? ""} yet.`,
	"selected-template-not-supported": (error: GeneratorError) =>
		`${error.generatorName ?? ""} does not support the selected ${error.frameworkName ?? ""} template.`,
	"required-slots-missing": (error: GeneratorError) => {
		const slots = error.missingSlots ?? [];
		const formattedSlots = new Intl.ListFormat("en", {
			style: "long",
			type: "conjunction",
		}).format(slots.map((slot) => `${slot} slot`));

		return `${error.generatorName ?? ""} requires the ${formattedSlots}, but ${error.frameworkName ?? ""} does not provide ${slots.length === 1 ? "it" : "them"}.`;
	},
	"command-version-probe-failed": (error: GeneratorError) =>
		`Command Version Probe Failed: ${error.command ?? ""} ${error.detail ?? ""}`,
	"command-version-missing": (error: GeneratorError) =>
		`Command Version Missing: ${error.command ?? ""}`,
} satisfies Record<
	typeof GeneratorErrorReason.Type,
	(error: GeneratorError) => string
>;

const RegistryErrorReason = Schema.Literals([
	"duplicate",
	"framework-slots-invalid",
	"adapter-duplicate",
	"adapter-addon-missing",
	"adapter-framework-missing",
	"adapter-slot-missing",
	"recipe-marker-invalid",
	"recipe-marker-missing",
	"recipe-marker-count",
	"recipe-marker-undeclared",
	"recipe-literal-missing",
	"recipe-duplicate",
	"recipe-template-missing",
	"recipe-template-unclaimed",
	"recipe-unverified",
	"recipe-destination-collision",
	"recipe-framework-unknown",
	"recipe-slot-unknown",
]);

const RegistryErrorFields = Schema.Struct({
	reason: RegistryErrorReason,
	registryId: Schema.String,
	subject: Schema.String,
	kind: Schema.optional(Schema.Literals(["Addon", "Framework", "Template"])),
	addon: Schema.optional(Schema.String),
	marker: Schema.optional(Schema.String),
	template: Schema.optional(Schema.String),
	framework: Schema.optional(Schema.String),
	destination: Schema.optional(Schema.String),
	detail: Schema.optional(Schema.String),
	slot: Schema.optional(Schema.String),
	cause: optionalCause,
});

type RegistryErrorPayload = typeof RegistryErrorFields.Type;

const registryRequiredFields = {
	duplicate: ["kind"],
	"framework-slots-invalid": [],
	"adapter-duplicate": [],
	"adapter-addon-missing": [],
	"adapter-framework-missing": [],
	"adapter-slot-missing": [],
	"recipe-marker-invalid": ["template", "marker", "detail"],
	"recipe-marker-missing": ["template", "marker"],
	"recipe-marker-count": ["template", "marker", "detail"],
	"recipe-marker-undeclared": ["template", "marker"],
	"recipe-literal-missing": ["template", "marker"],
	"recipe-duplicate": ["template"],
	"recipe-template-missing": ["template"],
	"recipe-template-unclaimed": ["template"],
	"recipe-unverified": ["addon", "template"],
	"recipe-destination-collision": ["addon", "framework", "destination"],
	"recipe-framework-unknown": ["addon", "framework"],
	"recipe-slot-unknown": ["addon", "framework", "slot"],
} satisfies Record<
	typeof RegistryErrorReason.Type,
	ReadonlyArray<keyof RegistryErrorPayload>
>;

const ValidRegistryErrorFields = RegistryErrorFields.pipe(
	Schema.check(
		Schema.makeFilter((payload) =>
			registryRequiredFields[payload.reason].every(
				(key) => payload[key] !== undefined,
			),
		),
	),
);

export class RegistryError extends Schema.TaggedError<RegistryError>()(
	"RegistryError",
	ValidRegistryErrorFields,
) {
	override get message() {
		return registryMessages[this.reason](this);
	}
}

const registryMessages = {
	duplicate: (error: RegistryError) =>
		`${error.kind ?? ""} Duplicate: ${error.subject}`,
	"framework-slots-invalid": (error: RegistryError) =>
		`Framework Slots Invalid: ${error.subject}`,
	"adapter-duplicate": (error: RegistryError) =>
		`Adapter Duplicate: ${error.subject}`,
	"adapter-addon-missing": (error: RegistryError) =>
		`Adapter Addon Missing: ${error.subject}`,
	"adapter-framework-missing": (error: RegistryError) =>
		`Adapter Framework Missing: ${error.subject}`,
	"adapter-slot-missing": (error: RegistryError) =>
		`Adapter Slot Missing: ${error.subject}`,
	"recipe-marker-invalid": (error: RegistryError) =>
		`Recipe Marker Invalid: ${error.marker ?? ""} in ${error.template ?? ""}: ${error.detail ?? ""}`,
	"recipe-marker-missing": (error: RegistryError) =>
		`Recipe Marker Missing: ${error.marker ?? ""} in ${error.template ?? ""}`,
	"recipe-marker-count": (error: RegistryError) =>
		`Recipe Marker Count: ${error.marker ?? ""} in ${error.template ?? ""}: ${error.detail ?? ""}`,
	"recipe-marker-undeclared": (error: RegistryError) =>
		`Recipe Marker Undeclared: ${error.marker ?? ""} in ${error.template ?? ""}`,
	"recipe-literal-missing": (error: RegistryError) =>
		`Recipe Literal Missing: ${error.marker ?? ""} in ${error.template ?? ""}`,
	"recipe-duplicate": (error: RegistryError) =>
		`Recipe Duplicate: ${error.template ?? ""}`,
	"recipe-template-missing": (error: RegistryError) =>
		`Recipe Template Missing: ${error.template ?? ""}`,
	"recipe-template-unclaimed": (error: RegistryError) =>
		`Recipe Template Unclaimed: ${error.template ?? ""}`,
	"recipe-unverified": (error: RegistryError) =>
		`Recipe Unverified: ${error.template ?? ""} (${error.addon ?? ""})`,
	"recipe-destination-collision": (error: RegistryError) =>
		`Recipe Destination Collision: ${error.destination ?? ""} for ${error.framework ?? ""} (${error.addon ?? ""})`,
	"recipe-framework-unknown": (error: RegistryError) =>
		`Recipe Framework Unknown: ${error.framework ?? ""} (${error.addon ?? ""})`,
	"recipe-slot-unknown": (error: RegistryError) =>
		`Recipe Slot Unknown: ${error.slot ?? ""} for ${error.framework ?? ""} (${error.addon ?? ""})`,
} satisfies Record<
	typeof RegistryErrorReason.Type,
	(error: RegistryError) => string
>;

export class CommandProbeError extends Schema.TaggedError<CommandProbeError>()(
	"CommandProbeError",
	{
		command: Schema.String,
		reason: Schema.Literal("probe-failed"),
		detail: Schema.String,
		cause: optionalCause,
	},
) {
	override get message() {
		return "Command Probe Failed";
	}
}

const SubprocessErrorReason = Schema.Literals([
	"spawn-error",
	"timeout-error",
	"output-limit-error",
	"non-zero-exit",
]);

const SubprocessErrorFields = Schema.Struct({
	reason: SubprocessErrorReason,
	command: Schema.String,
	args: Schema.Array(Schema.String),
	cwd: Schema.optional(Schema.String),
	detail: Schema.optional(Schema.String),
	timeoutMs: Schema.optional(Schema.Finite),
	elapsedMs: Schema.optional(Schema.Finite),
	maxOutputBytes: Schema.optional(Schema.Finite),
	exitCode: Schema.optional(Schema.Finite),
	cause: optionalCause,
});

type SubprocessErrorPayload = typeof SubprocessErrorFields.Type;

const subprocessRequiredFields = {
	"spawn-error": ["detail", "cause"],
	"timeout-error": ["timeoutMs", "elapsedMs"],
	"output-limit-error": ["maxOutputBytes"],
	"non-zero-exit": ["exitCode"],
} satisfies Record<
	typeof SubprocessErrorReason.Type,
	ReadonlyArray<keyof SubprocessErrorPayload>
>;

const ValidSubprocessErrorFields = SubprocessErrorFields.pipe(
	Schema.check(
		Schema.makeFilter((payload) =>
			subprocessRequiredFields[payload.reason].every(
				(key) => payload[key] !== undefined,
			),
		),
	),
);

export class SubprocessError extends Schema.TaggedError<SubprocessError>()(
	"SubprocessError",
	ValidSubprocessErrorFields,
) {
	override get message() {
		return subprocessMessages[this.reason](this);
	}
}

function subprocessCommand(error: SubprocessError): string {
	return [error.command, ...error.args].join(" ");
}

const subprocessMessages = {
	"spawn-error": (error: SubprocessError) =>
		`Subprocess Spawn Error: ${subprocessCommand(error)}. ${error.detail ?? ""}`,
	"timeout-error": (error: SubprocessError) =>
		`Subprocess Timeout Error: ${subprocessCommand(error)} exceeded ${error.elapsedMs ?? 0}ms.`,
	"output-limit-error": (error: SubprocessError) =>
		`Subprocess Output Limit Error: ${subprocessCommand(error)} exceeded ${error.maxOutputBytes ?? 0} bytes.`,
	"non-zero-exit": (error: SubprocessError) =>
		`Subprocess Non-Zero Exit: ${subprocessCommand(error)} exited with code ${error.exitCode ?? 0}.${error.detail === undefined ? "" : ` ${error.detail}`}`,
} satisfies Record<
	typeof SubprocessErrorReason.Type,
	(error: SubprocessError) => string
>;

const ModuleConfigErrorReason = Schema.Literals([
	"not-found",
	"read-failed",
	"parse-failed",
	"invalid",
	"directory-failed",
	"write-failed",
]);

const ModuleConfigErrorFields = Schema.Struct({
	filePath: Schema.String,
	reason: ModuleConfigErrorReason,
	detail: Schema.optional(Schema.String),
	issues: Schema.optional(Schema.Array(Schema.String)),
	cause: optionalCause,
});

type ModuleConfigErrorPayload = typeof ModuleConfigErrorFields.Type;

const moduleConfigRequiredFields = {
	"not-found": [],
	"read-failed": [],
	"parse-failed": ["detail"],
	invalid: ["issues"],
	"directory-failed": [],
	"write-failed": [],
} satisfies Record<
	typeof ModuleConfigErrorReason.Type,
	ReadonlyArray<keyof ModuleConfigErrorPayload>
>;

const ValidModuleConfigErrorFields = ModuleConfigErrorFields.pipe(
	Schema.check(
		Schema.makeFilter((payload) =>
			moduleConfigRequiredFields[payload.reason].every(
				(key) => payload[key] !== undefined,
			),
		),
	),
);

export class ModuleConfigError extends Schema.TaggedError<ModuleConfigError>()(
	"ModuleConfigError",
	ValidModuleConfigErrorFields,
) {
	override get message() {
		return moduleConfigMessages[this.reason](this);
	}
}

const moduleConfigMessages = {
	"not-found": (error: ModuleConfigError) =>
		`Module Config Not Found: ${error.filePath}`,
	"read-failed": (error: ModuleConfigError) =>
		`Module Config Read Failed: ${error.filePath}`,
	"parse-failed": (error: ModuleConfigError) =>
		`Module Config Parse Failed: ${error.filePath}: ${error.detail ?? ""}`,
	invalid: (error: ModuleConfigError) =>
		`Invalid Module Config: ${error.filePath}\n${(error.issues ?? [])
			.map((issue) => `  ${issue}`)
			.join("\n")}`,
	"directory-failed": (error: ModuleConfigError) =>
		`Module Config Directory Failed: ${error.filePath}`,
	"write-failed": (error: ModuleConfigError) =>
		`Module Config Write Failed: ${error.filePath}`,
} satisfies Record<
	typeof ModuleConfigErrorReason.Type,
	(error: ModuleConfigError) => string
>;

export class DuplicateModuleIdError extends Schema.TaggedError<DuplicateModuleIdError>()(
	"DuplicateModuleIdError",
	{
		moduleId: Schema.String,
		firstPath: Schema.String,
		secondPath: Schema.String,
		cause: optionalCause,
	},
) {
	override get message() {
		return `${this.firstPath} and ${this.secondPath} both use module id "${this.moduleId}". Delete the copy, or give it its own five letter id.`;
	}
}

export class ModuleIdGenerationError extends Schema.TaggedError<ModuleIdGenerationError>()(
	"ModuleIdGenerationError",
	{ cause: optionalCause },
) {
	override get message() {
		return "Module Id Generation Failed";
	}
}

const StateErrorReason = Schema.Literals([
	"schema-version-unknown",
	"cli-version-older",
	"registries-unsupported",
	"manifest-parse-failed",
	"manifest-invalid",
	"lockfile-parse-failed",
	"lockfile-invalid",
	"state-bundle-parse-failed",
	"state-bundle-invalid",
	"base-hash-failed",
	"state-bundle-read-failed",
	"manifest-missing",
	"manifest-read-failed",
	"manifest-directory-failed",
	"manifest-write-failed",
	"lockfile-read-failed",
	"lockfile-missing",
	"lockfile-directory-failed",
	"lockfile-write-failed",
	"base-hash-invalid",
	"base-read-failed",
	"base-hash-mismatch",
	"base-directory-failed",
	"base-write-failed",
	"base-directory-read-failed",
	"base-remove-failed",
	"command-interrupted",
	"staging-remove-failed",
]);

const StateErrorFields = Schema.Struct({
	filePath: Schema.String,
	reason: StateErrorReason,
	detail: Schema.optional(Schema.String),
	projectCliVersion: Schema.optional(Schema.String),
	runningCliVersion: Schema.optional(Schema.String),
	issues: Schema.optional(Schema.Array(Schema.String)),
	registries: Schema.optional(Schema.Array(Schema.String)),
	interruptedCommand: Schema.optional(Schema.Array(Schema.String)),
	cause: optionalCause,
});

type StateErrorPayload = typeof StateErrorFields.Type;

const stateRequiredFields = {
	"schema-version-unknown": [],
	"cli-version-older": ["projectCliVersion", "runningCliVersion"],
	"registries-unsupported": ["registries"],
	"manifest-parse-failed": ["detail"],
	"manifest-invalid": ["issues"],
	"lockfile-parse-failed": ["detail"],
	"lockfile-invalid": ["issues"],
	"state-bundle-parse-failed": ["detail"],
	"state-bundle-invalid": ["issues"],
	"base-hash-failed": [],
	"state-bundle-read-failed": [],
	"manifest-missing": [],
	"manifest-read-failed": [],
	"manifest-directory-failed": [],
	"manifest-write-failed": [],
	"lockfile-read-failed": [],
	"lockfile-missing": [],
	"lockfile-directory-failed": [],
	"lockfile-write-failed": [],
	"base-hash-invalid": [],
	"base-read-failed": [],
	"base-hash-mismatch": [],
	"base-directory-failed": [],
	"base-write-failed": [],
	"base-directory-read-failed": [],
	"base-remove-failed": [],
	"command-interrupted": [],
	"staging-remove-failed": [],
} satisfies Record<
	typeof StateErrorReason.Type,
	ReadonlyArray<keyof StateErrorPayload>
>;

const ValidStateErrorFields = StateErrorFields.pipe(
	Schema.check(
		Schema.makeFilter((payload) =>
			stateRequiredFields[payload.reason].every(
				(key) => payload[key] !== undefined,
			),
		),
	),
);

export class StateError extends Schema.TaggedError<StateError>()(
	"StateError",
	ValidStateErrorFields,
) {
	override get message() {
		return stateMessages[this.reason](this);
	}
}

export const UNKNOWN_STATE_VERSION_MESSAGE =
	"We can't read this project's metadata because it was saved by a different version of Forge.";

export const THIRD_PARTY_REGISTRIES_MESSAGE =
	"We don't support third party registries yet.";

function registriesUnsupportedMessage(registries: ReadonlyArray<string>) {
	const noun = registries.length === 1 ? "registry" : "registries";
	const names = new Intl.ListFormat("en", {
		style: "long",
		type: "conjunction",
	}).format(registries);

	return `This project uses the third party ${noun} ${names}. ${THIRD_PARTY_REGISTRIES_MESSAGE}`;
}

function newerCliMessage(error: StateError) {
	return `This project was last changed by Forge ${error.projectCliVersion ?? ""}, but you're running Forge ${error.runningCliVersion ?? ""}. Run Forge ${error.projectCliVersion ?? ""} or newer, for example with "npx @ryuugg/forge@latest", then try again.`;
}

const stateMessages = {
	"schema-version-unknown": (error: StateError) =>
		error.projectCliVersion === undefined
			? UNKNOWN_STATE_VERSION_MESSAGE
			: newerCliMessage(error),
	"cli-version-older": newerCliMessage,
	"registries-unsupported": (error: StateError) =>
		registriesUnsupportedMessage(error.registries ?? []),
	"manifest-parse-failed": (error: StateError) =>
		`Manifest Parse Failed: ${error.detail ?? ""}`,
	"manifest-invalid": (error: StateError) =>
		`Invalid Manifest\n${(error.issues ?? [])
			.map((issue) => `  ${issue}`)
			.join("\n")}`,
	"lockfile-parse-failed": (error: StateError) =>
		`Lockfile Parse Failed: ${error.detail ?? ""}`,
	"lockfile-invalid": (error: StateError) =>
		`Invalid Lockfile\n${(error.issues ?? [])
			.map((issue) => `  ${issue}`)
			.join("\n")}`,
	"state-bundle-parse-failed": (error: StateError) =>
		`State Bundle Parse Failed: ${error.detail ?? ""}`,
	"state-bundle-invalid": (error: StateError) =>
		`Invalid State Bundle\n${(error.issues ?? [])
			.map((issue) => `  ${issue}`)
			.join("\n")}`,
	"base-hash-failed": () => "Base Hash Failed",
	"state-bundle-read-failed": () => "State Bundle Read Failed",
	"manifest-missing": () => "Manifest Not Found",
	"manifest-read-failed": () => "Manifest Read Failed",
	"manifest-directory-failed": () => "Manifest Directory Failed",
	"manifest-write-failed": () => "Manifest Write Failed",
	"lockfile-read-failed": () => "Lockfile Read Failed",
	"lockfile-missing": () =>
		"This project's .forge/lock.json is missing, so Forge can't tell which files it manages. Restore it from version control.",
	"lockfile-directory-failed": () => "Lockfile Directory Failed",
	"lockfile-write-failed": () => "Lockfile Write Failed",
	"base-hash-invalid": () => "Invalid Base Hash",
	"base-read-failed": () => "Base Read Failed",
	"base-hash-mismatch": () => "Base Hash Mismatch",
	"base-directory-failed": () => "Base Directory Failed",
	"base-write-failed": () => "Base Write Failed",
	"base-directory-read-failed": () => "Base Directory Read Failed",
	"base-remove-failed": () => "Base Remove Failed",
	"staging-remove-failed": () => "Staging Remove Failed",
	"command-interrupted": (error: StateError) => {
		if (error.interruptedCommand === undefined)
			return "An earlier Forge command stopped before it finished and left no record Forge can finish. Restore this project from version control, then delete .forge/state.json.";

		const command = commandLabel(error.interruptedCommand);
		if (error.interruptedCommand[0] === "create")
			return `${command} stopped before it finished. Delete this project's directory and run ${command} again.`;

		return `${command} stopped before it finished. Forge still records this project's earlier state, though some files may already have changed. Run ${command} again with the same choices to finish it. If it still refuses, restore this project from version control, remove any files it added, and delete .forge/state.json.`;
	},
} satisfies Record<typeof StateErrorReason.Type, (error: StateError) => string>;

export function commandLabel(command: ReadonlyArray<string>) {
	return ["forge", ...command].join(" ");
}

const ProjectLockErrorReason = Schema.Literals([
	"held",
	"held-elsewhere",
	"lock-unreadable",
	"lock-contended",
	"lock-failed",
]);

export const LockHolderSchema = Schema.Struct({
	pid: Schema.Int,
	host: Schema.String,
	command: Schema.Array(Schema.String),
});

const ProjectLockErrorFields = Schema.Struct({
	filePath: Schema.String,
	reason: ProjectLockErrorReason,
	holder: Schema.optional(LockHolderSchema),
	cause: optionalCause,
});

const lockRequiredFields = {
	held: ["holder"],
	"held-elsewhere": ["holder"],
	"lock-unreadable": [],
	"lock-contended": [],
	"lock-failed": [],
} satisfies Record<
	typeof ProjectLockErrorReason.Type,
	ReadonlyArray<keyof typeof ProjectLockErrorFields.Type>
>;

export class ProjectLockError extends Schema.TaggedError<ProjectLockError>()(
	"ProjectLockError",
	ProjectLockErrorFields.pipe(
		Schema.check(
			Schema.makeFilter((payload) =>
				lockRequiredFields[payload.reason].every(
					(key) => payload[key] !== undefined,
				),
			),
		),
	),
) {
	override get message() {
		return lockMessages[this.reason](this);
	}
}

const lockMessages = {
	held: (error: ProjectLockError) =>
		`Another Forge command (${commandLabel(error.holder?.command ?? [])}) is running in this project. Wait for it to finish, then try again. If it isn't running, delete .forge/command.lock.`,
	"held-elsewhere": (error: ProjectLockError) =>
		`Another Forge command (${commandLabel(error.holder?.command ?? [])}) is running in this project on ${error.holder?.host ?? "another machine"}. If it has stopped, delete .forge/command.lock and try again.`,
	"lock-unreadable": () =>
		"We can't tell whether another Forge command is running in this project, because .forge/command.lock is unreadable. If none is running, delete that file and try again.",
	"lock-contended": () =>
		"Another Forge command started in this project at the same time. Run yours again once it finishes. If this keeps happening, delete .forge/command.lock.takeover.",
	"lock-failed": (error: ProjectLockError) =>
		`Command Lock Failed: ${formatCause(error.cause)}`,
} satisfies Record<
	typeof ProjectLockErrorReason.Type,
	(error: ProjectLockError) => string
>;

export class DiscoveryError extends Schema.TaggedError<DiscoveryError>()(
	"DiscoveryError",
	{
		path: Schema.String,
		reason: Schema.Literal("module-discovery-failed"),
		cause: Schema.Defect(),
	},
) {
	override get message() {
		return `Module Discovery Failed: ${formatCause(this.cause)}`;
	}
}

const PlannerErrorReason = Schema.Literals([
	"ensured-module-type-conflict",
	"ensured-app-module-conflict",
	"ensured-package-module-conflict",
	"ensured-module-conflict",
	"multiple-templates-selected",
	"definition-dependency-missing",
	"definition-dependency-inactive",
	"definition-cycle-detected",
	"adapter-target-must-be-module",
	"adapter-framework-missing",
	"module-key-conflict",
	"module-root-conflict",
	"selected-target-missing",
	"ensured-module-missing",
	"target-module-missing",
	"slot-path-requires-module-target",
	"slot-path-module-missing",
	"slot-path-target-mismatch",
	"slot-path-invalid",
	"leaf-file-conflict",
	"content-hash-failed",
	"write-path-collision",
	"definition-missing",
	"multiple-targets-selected",
	"dependency-version-conflict",
]);

const PlannerErrorFields = Schema.Struct({
	path: Schema.String,
	reason: PlannerErrorReason,
	category: Schema.optional(Schema.String),
	detail: Schema.optional(Schema.String),
	cause: optionalCause,
});

type PlannerErrorPayload = typeof PlannerErrorFields.Type;

const plannerRequiredFields = {
	"ensured-module-type-conflict": [],
	"ensured-app-module-conflict": [],
	"ensured-package-module-conflict": [],
	"ensured-module-conflict": [],
	"multiple-templates-selected": ["category", "detail"],
	"definition-dependency-missing": [],
	"definition-dependency-inactive": [],
	"definition-cycle-detected": [],
	"adapter-target-must-be-module": [],
	"adapter-framework-missing": [],
	"module-key-conflict": ["detail"],
	"module-root-conflict": [],
	"selected-target-missing": [],
	"ensured-module-missing": [],
	"target-module-missing": [],
	"slot-path-requires-module-target": [],
	"slot-path-module-missing": [],
	"slot-path-target-mismatch": [],
	"slot-path-invalid": ["detail"],
	"leaf-file-conflict": [],
	"content-hash-failed": [],
	"write-path-collision": ["detail"],
	"definition-missing": [],
	"multiple-targets-selected": [],
	"dependency-version-conflict": ["detail"],
} satisfies Record<
	typeof PlannerErrorReason.Type,
	ReadonlyArray<keyof PlannerErrorPayload>
>;

const ValidPlannerErrorFields = PlannerErrorFields.pipe(
	Schema.check(
		Schema.makeFilter((payload) =>
			plannerRequiredFields[payload.reason].every(
				(key) => payload[key] !== undefined,
			),
		),
	),
);

export class PlannerError extends Schema.TaggedError<PlannerError>()(
	"PlannerError",
	ValidPlannerErrorFields,
) {
	override get message() {
		return plannerMessages[this.reason](this);
	}
}

const plannerMessages = {
	"ensured-module-type-conflict": () => "Ensured Module Type Conflict",
	"ensured-app-module-conflict": () => "Ensured App Module Conflict",
	"ensured-package-module-conflict": () => "Ensured Package Module Conflict",
	"ensured-module-conflict": () => "Ensured Module Conflict",
	"multiple-templates-selected": (error: PlannerError) => error.detail ?? "",
	"definition-dependency-missing": () => "Definition Dependency Missing",
	"definition-dependency-inactive": () => "Definition Dependency Inactive",
	"definition-cycle-detected": () => "Definition Cycle Detected",
	"adapter-target-must-be-module": () => "Adapter Target Must Be Module",
	"adapter-framework-missing": () => "Adapter Framework Missing",
	"module-key-conflict": (error: PlannerError) => error.detail ?? "",
	"module-root-conflict": () => "Module Root Conflict",
	"selected-target-missing": () => "Selected Target Missing",
	"ensured-module-missing": () => "Ensured Module Missing",
	"target-module-missing": () => "Target Module Missing",
	"slot-path-requires-module-target": () => "Slot Path Requires Module Target",
	"slot-path-module-missing": () => "Slot Path Module Missing",
	"slot-path-target-mismatch": () => "Slot Path Target Mismatch",
	"slot-path-invalid": (error: PlannerError) => error.detail ?? "",
	"leaf-file-conflict": () => "Leaf File Conflict",
	"content-hash-failed": () => "Content Hash Failed",
	"write-path-collision": (error: PlannerError) => error.detail ?? "",
	"definition-missing": () => "Definition Missing",
	"multiple-targets-selected": () => "Multiple Targets Selected",
	"dependency-version-conflict": (error: PlannerError) => error.detail ?? "",
} satisfies Record<
	typeof PlannerErrorReason.Type,
	(error: PlannerError) => string
>;

export class RendererError extends Schema.TaggedError<RendererError>()(
	"RendererError",
	{
		path: Schema.String,
		reason: Schema.Literal("render-failed"),
		cause: Schema.Defect(),
	},
) {
	override get message() {
		return `Render Failed: ${formatCause(this.cause)}`;
	}
}

export const ApplyRefusalReason = Schema.Literals([
	"move-source-missing",
	"move-destination-exists",
	"managed-file-modified",
	"managed-file-unreadable",
	"managed-base-damaged",
	"unmanaged-file-exists",
]);

export type ApplyRefusalReason = typeof ApplyRefusalReason.Type;

const ApplyErrorReason = Schema.Literals([
	"move-source-missing",
	"move-destination-exists",
	"directory-move-failed",
	"path-escapes-project-root",
	"content-hash-failed",
	"file-read-failed",
	"json-parse-failed",
	"managed-file-modified",
	"managed-file-unreadable",
	"managed-base-damaged",
	"managed-base-read-failed",
	"resolution-label-unknown",
	"unmanaged-file-exists",
	"preflight-failed",
	"managed-base-forbidden",
	"artifact-id-mismatch",
	"managed-base-content-missing",
	"managed-base-hash-mismatch",
	"staging-directory-failed",
	"staged-directory-write-failed",
	"staged-file-write-failed",
	"atomic-state-backup-failed",
	"file-remove-failed",
	"directory-write-failed",
	"atomic-file-write-failed",
	"base-directory-failed",
	"atomic-base-write-failed",
	"atomic-manifest-write-failed",
	"atomic-lockfile-write-failed",
	"atomic-state-publish-failed",
	"resume-file-changed",
]);

const ApplyPreflightSchema = Schema.Struct({
	conflicts: Schema.optional(
		Schema.Array(
			Schema.Struct({
				base: Schema.Unknown,
				forge: Schema.Unknown,
				label: Schema.String,
				resolvedBy: Schema.Array(
					Schema.Literals(["keep-user", "accept-forge"]),
				),
				user: Schema.Unknown,
			}),
		),
	),
	hasConflicts: Schema.Boolean,
	hasManagedRemovals: Schema.Boolean,
	hasManagedRefusals: Schema.Boolean,
	hasUnmanagedRefusals: Schema.Boolean,
	hasUnmanagedRemovals: Schema.Boolean,
	outsideRemoval: Schema.optional(Schema.Array(Schema.String)),
	refusals: Schema.optional(
		Schema.Array(
			Schema.Struct({
				resolvedBy: Schema.Array(
					Schema.Literals(["keep-user", "accept-forge"]),
				),
				reason: ApplyRefusalReason,
				operation: Schema.Literals(["removal", "write"]),
				path: Schema.String,
			}),
		),
	),
});

const ApplyErrorFields = Schema.Struct({
	path: Schema.String,
	reason: ApplyErrorReason,
	detail: Schema.optional(Schema.String),
	cause: optionalCause,
	preflight: Schema.optional(ApplyPreflightSchema),
});

type ApplyErrorPayload = typeof ApplyErrorFields.Type;

const applyRequiredFields = {
	"move-source-missing": [],
	"move-destination-exists": [],
	"directory-move-failed": [],
	"path-escapes-project-root": [],
	"content-hash-failed": [],
	"file-read-failed": [],
	"json-parse-failed": [],
	"managed-file-modified": [],
	"managed-file-unreadable": [],
	"managed-base-damaged": [],
	"managed-base-read-failed": [],
	"resolution-label-unknown": ["detail"],
	"unmanaged-file-exists": [],
	"preflight-failed": ["detail"],
	"managed-base-forbidden": [],
	"artifact-id-mismatch": [],
	"managed-base-content-missing": [],
	"managed-base-hash-mismatch": [],
	"staging-directory-failed": [],
	"staged-directory-write-failed": [],
	"staged-file-write-failed": [],
	"atomic-state-backup-failed": [],
	"file-remove-failed": [],
	"directory-write-failed": [],
	"atomic-file-write-failed": [],
	"base-directory-failed": [],
	"atomic-base-write-failed": [],
	"atomic-manifest-write-failed": [],
	"atomic-lockfile-write-failed": [],
	"atomic-state-publish-failed": [],
	"resume-file-changed": ["detail"],
} satisfies Record<
	typeof ApplyErrorReason.Type,
	ReadonlyArray<keyof ApplyErrorPayload>
>;

const ValidApplyErrorFields = ApplyErrorFields.pipe(
	Schema.check(
		Schema.makeFilter((payload) =>
			applyRequiredFields[payload.reason].every(
				(key) => payload[key] !== undefined,
			),
		),
	),
);

export class ApplyError extends Schema.TaggedError<ApplyError>()(
	"ApplyError",
	ValidApplyErrorFields,
) {
	override get message() {
		return applyMessages[this.reason](this);
	}
}

const applyMessages = {
	"move-source-missing": () => "Move Source Missing",
	"move-destination-exists": () => "Move Destination Exists",
	"directory-move-failed": (error: ApplyError) =>
		`We couldn't move ${error.path}. Run forge update again. Do not restore the folders with Git.`,
	"path-escapes-project-root": () => "Path Escapes Project Root",
	"content-hash-failed": () => "Content Hash Failed",
	"file-read-failed": () => "File Read Failed",
	"json-parse-failed": () => "Managed JSON Parse Failed",
	"managed-file-modified": () => "Managed File Modified",
	"managed-file-unreadable": () => "Managed File Unreadable",
	"managed-base-damaged": () => "Managed Base Damaged",
	"managed-base-read-failed": (error: ApplyError) =>
		`Managed Base Read Failed: ${error.path}`,
	"resolution-label-unknown": (error: ApplyError) => error.detail ?? "",
	"unmanaged-file-exists": () => "Unmanaged File Exists",
	"preflight-failed": (error: ApplyError) => error.detail ?? "",
	"managed-base-forbidden": () => "Managed Base Forbidden",
	"artifact-id-mismatch": (error: ApplyError) =>
		`Artifact Id Mismatch: ${error.path}`,
	"managed-base-content-missing": () => "Managed Base Content Missing",
	"managed-base-hash-mismatch": () => "Managed Base Hash Mismatch",
	"staging-directory-failed": () => "Staging Directory Failed",
	"staged-directory-write-failed": () => "Staged Directory Write Failed",
	"staged-file-write-failed": () => "Staged File Write Failed",
	"atomic-state-backup-failed": () => "Atomic State Backup Failed",
	"file-remove-failed": () => "File Remove Failed",
	"directory-write-failed": () => "Directory Write Failed",
	"atomic-file-write-failed": () => "Atomic File Write Failed",
	"base-directory-failed": () => "Base Directory Failed",
	"atomic-base-write-failed": () => "Atomic Base Write Failed",
	"atomic-manifest-write-failed": () => "Atomic Manifest Write Failed",
	"atomic-lockfile-write-failed": () => "Atomic Lockfile Write Failed",
	"atomic-state-publish-failed": () => "Atomic State Publish Failed",
	"resume-file-changed": (error: ApplyError) =>
		`${error.path} changed after ${error.detail ?? "the last Forge command"} stopped, so Forge can't finish it safely. Put that file back, or restore this project from version control and delete .forge/state.json.`,
} satisfies Record<typeof ApplyErrorReason.Type, (error: ApplyError) => string>;

export const PlannerErrors = Schema.Union([
	PlannerError,
	GeneratorError,
	DiscoveryError,
	DuplicateModuleIdError,
	ModuleConfigError,
	ModuleIdGenerationError,
	RendererError,
	StateError,
]);

export type PlannerErrors = typeof PlannerErrors.Type;

export const ApplyErrors = Schema.Union([ApplyError, StateError]);
export type ApplyErrors = typeof ApplyErrors.Type;

export const StateErrors = Schema.Union([StateError]);
export type StateErrors = typeof StateErrors.Type;

export const RegistryErrors = Schema.Union([RegistryError, GeneratorError]);
export type RegistryErrors = typeof RegistryErrors.Type;
