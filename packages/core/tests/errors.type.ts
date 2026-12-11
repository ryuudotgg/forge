import {
	ApplyRefused,
	CommandInterrupted,
	CommandProbeError,
	ForgeError,
	LockfileMissing,
	ManifestMissing,
	OlderCli,
	Refusal,
	SubprocessError,
	UnknownStateVersion,
	UnsupportedRegistries,
} from "../src/errors";

const preflight = {
	hasConflicts: false,
	hasManagedRefusals: false,
	hasManagedRemovals: false,
	hasUnmanagedRefusals: false,
	hasUnmanagedRemovals: false,
};

new ForgeError({ message: "Content Hash Failed" });
new ForgeError({ path: "turbo.json", message: "File Read Failed" });
// @ts-expect-error a general error carries the sentence it prints
new ForgeError({ path: "turbo.json" });

new Refusal({ message: "Pick an email provider first." });
// @ts-expect-error a refusal is its sentence
new Refusal({});

new UnknownStateVersion({ filePath: ".forge/lock.json" });
new UnknownStateVersion({
	filePath: ".forge/lock.json",
	newerCli: { projectCliVersion: "2.0.0", runningCliVersion: "1.0.0" },
});

new UnknownStateVersion({
	filePath: ".forge/lock.json",
	// @ts-expect-error naming a newer Forge needs the running version too
	newerCli: { projectCliVersion: "2.0.0" },
});

new OlderCli({
	filePath: ".forge/manifest.json",
	projectCliVersion: "2.0.0",
	runningCliVersion: "1.0.0",
});

// @ts-expect-error the older CLI sentence names both versions
new OlderCli({ filePath: ".forge/manifest.json", projectCliVersion: "2.0.0" });

new UnsupportedRegistries({ filePath: ".forge/manifest.json", registries: [] });
// @ts-expect-error the sentence names the registries
new UnsupportedRegistries({ filePath: ".forge/manifest.json" });

new LockfileMissing({ filePath: ".forge/lock.json" });
// @ts-expect-error each state refusal names the file it read
new LockfileMissing({});

new ManifestMissing({ filePath: ".forge/manifest.json" });
// @ts-expect-error each state refusal names the file it read
new ManifestMissing({});

new CommandInterrupted({ filePath: ".forge/state.json" });
// @ts-expect-error each state refusal names the file it read
new CommandInterrupted({ interruptedCommand: ["update"] });

new ApplyRefused({ path: "turbo.json", message: "Refused.", preflight });
// @ts-expect-error a refusal carries the data its guidance is built from
new ApplyRefused({ path: "turbo.json", message: "Refused." });

new CommandProbeError({
	command: "pnpm",
	reason: "probe-failed",
	detail: "missing",
});

// @ts-expect-error a probe failure names its detail
new CommandProbeError({ command: "pnpm", reason: "probe-failed" });

new SubprocessError({ command: "git", args: ["status"], exitCode: 128 });
// @ts-expect-error a non-zero exit names its exit code
new SubprocessError({ command: "git", args: ["status"] });
