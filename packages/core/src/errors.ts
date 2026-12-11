import { PlatformError, Schema } from "effect";

export function formatCause(cause: unknown) {
	return cause instanceof PlatformError.PlatformError
		? String(cause.reason)
		: String(cause);
}

const optionalCause = Schema.optional(Schema.Defect());

export class ForgeError extends Schema.TaggedError<ForgeError>()("ForgeError", {
	path: Schema.optional(Schema.String),
	message: Schema.String,
	cause: optionalCause,
}) {}

export class Refusal extends Schema.TaggedError<Refusal>()("Refusal", {
	message: Schema.String,
}) {}

export const UNKNOWN_STATE_VERSION_MESSAGE =
	"We can't read this project's metadata because it was saved by a different version of Forge.";

export const THIRD_PARTY_REGISTRIES_MESSAGE =
	"We don't support third party registries yet.";

const CliVersions = Schema.Struct({
	projectCliVersion: Schema.String,
	runningCliVersion: Schema.String,
});

function newerCliMessage(versions: typeof CliVersions.Type) {
	return `This project was last changed by Forge ${versions.projectCliVersion}, but you're running Forge ${versions.runningCliVersion}. Run Forge ${versions.projectCliVersion} or newer, for example with "npx @ryuugg/forge@latest", then try again.`;
}

export class UnknownStateVersion extends Schema.TaggedError<UnknownStateVersion>()(
	"UnknownStateVersion",
	{
		filePath: Schema.String,
		newerCli: Schema.optional(CliVersions),
		cause: optionalCause,
	},
) {
	override get message() {
		return this.newerCli === undefined
			? UNKNOWN_STATE_VERSION_MESSAGE
			: newerCliMessage(this.newerCli);
	}
}

export class OlderCli extends Schema.TaggedError<OlderCli>()("OlderCli", {
	filePath: Schema.String,
	...CliVersions.fields,
}) {
	override get message() {
		return newerCliMessage(this);
	}
}

export class UnsupportedRegistries extends Schema.TaggedError<UnsupportedRegistries>()(
	"UnsupportedRegistries",
	{
		filePath: Schema.String,
		registries: Schema.Array(Schema.String),
	},
) {
	override get message() {
		const noun = this.registries.length === 1 ? "registry" : "registries";
		const names = new Intl.ListFormat("en", {
			style: "long",
			type: "conjunction",
		}).format(this.registries);

		return `This project uses the third party ${noun} ${names}. ${THIRD_PARTY_REGISTRIES_MESSAGE}`;
	}
}

export class LockfileMissing extends Schema.TaggedError<LockfileMissing>()(
	"LockfileMissing",
	{ filePath: Schema.String },
) {
	override get message() {
		return "This project's .forge/lock.json is missing, so Forge can't tell which files it manages. Restore it from version control.";
	}
}

export class ManifestMissing extends Schema.TaggedError<ManifestMissing>()(
	"ManifestMissing",
	{ filePath: Schema.String },
) {
	override get message() {
		return "Manifest Not Found";
	}
}

export function commandLabel(command: ReadonlyArray<string>) {
	return ["forge", ...command].join(" ");
}

export class CommandInterrupted extends Schema.TaggedError<CommandInterrupted>()(
	"CommandInterrupted",
	{
		filePath: Schema.String,
		interruptedCommand: Schema.optional(Schema.Array(Schema.String)),
	},
) {
	override get message() {
		if (this.interruptedCommand === undefined)
			return "An earlier Forge command stopped before it finished and left no record Forge can finish. Restore this project from version control, then delete .forge/state.json.";

		const command = commandLabel(this.interruptedCommand);
		if (this.interruptedCommand[0] === "create")
			return `${command} stopped before it finished. Delete this project's directory and run ${command} again.`;

		return `${command} stopped before it finished. Forge still records this project's earlier state, though some files may already have changed. Run ${command} again with the same choices to finish it. If it still refuses, restore this project from version control, remove any files it added, and delete .forge/state.json.`;
	}
}

export class BaseUnreadable extends Schema.TaggedError<BaseUnreadable>()(
	"BaseUnreadable",
	{
		filePath: Schema.String,
		message: Schema.String,
		cause: optionalCause,
	},
) {}

export const ApplyRefusalReason = Schema.Literals([
	"move-source-missing",
	"move-destination-exists",
	"managed-file-modified",
	"managed-file-unreadable",
	"managed-base-damaged",
	"unmanaged-file-exists",
]);

export type ApplyRefusalReason = typeof ApplyRefusalReason.Type;

const Resolution = Schema.Literals(["user", "forge"]);

const ApplyPreflightSchema = Schema.Struct({
	conflicts: Schema.optional(
		Schema.Array(
			Schema.Struct({
				base: Schema.Unknown,
				forge: Schema.Unknown,
				label: Schema.String,
				resolvedBy: Schema.Array(Resolution),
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
				resolvedBy: Schema.Array(Resolution),
				reason: ApplyRefusalReason,
				operation: Schema.Literals(["removal", "write"]),
				path: Schema.String,
			}),
		),
	),
});

export class ApplyRefused extends Schema.TaggedError<ApplyRefused>()(
	"ApplyRefused",
	{
		path: Schema.String,
		message: Schema.String,
		preflight: ApplyPreflightSchema,
	},
) {}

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

export class SubprocessError extends Schema.TaggedError<SubprocessError>()(
	"SubprocessError",
	{
		command: Schema.String,
		args: Schema.Array(Schema.String),
		cwd: Schema.optional(Schema.String),
		exitCode: Schema.Finite,
		detail: Schema.optional(Schema.String),
		cause: optionalCause,
	},
) {
	override get message() {
		return `Subprocess Non-Zero Exit: ${[this.command, ...this.args].join(" ")} exited with code ${this.exitCode}.${this.detail === undefined ? "" : ` ${this.detail}`}`;
	}
}
