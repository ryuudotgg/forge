import { LONG_RUNNING_TIMEOUT_MS, Subprocess } from "@ryuugg/core";
import { Cause, Effect, Exit, Option } from "effect";
import { warnFailed } from "../../outcome";
import { confirm, text } from "../../prompt";
import { runCliEffect } from "../../runtime";
import { defineStep, SKIP } from "../types";

const DEFAULT_MESSAGE = "chore: initialize repository via forge";

function gitInit(dir: string, message: string) {
	return Effect.gen(function* () {
		const runGit = (args: ReadonlyArray<string>) =>
			Subprocess.run({
				command: "git",
				args,
				cwd: dir,
				timeoutMs: LONG_RUNNING_TIMEOUT_MS,
				outputMode: "capture",
			});

		yield* runGit(["init"]);
		yield* runGit(["add", "-A"]);

		const commit = yield* runGit(["commit", "-m", message]);
		return commit.output.trim();
	});
}

async function runGitInit(dir: string, message: string) {
	const exit = await runCliEffect(gitInit(dir, message));
	if (Exit.isFailure(exit)) {
		if (Option.isNone(Cause.findErrorOption(exit.cause)))
			console.error(Cause.squash(exit.cause));

		warnFailed(
			"We couldn't create the initial commit, so set up git yourself when you're ready.",
		);
	}
}

const gitInitStep = defineStep({
	id: "gitInit",
	group: "outro",
	schema: null,
	configKey: null,
	flags: ["--no-git"],

	shouldRun: () => true,

	async decide(config, interactive) {
		if (!interactive || config.gitInit !== undefined) return {};

		const shouldInit = await confirm({
			message: "Do you want to initialize a Git Repository?",
			active: "Yes & Modify Message (Recommended)",
			inactive: "No",
		});

		if (!shouldInit) return { gitInit: false };

		const message = await text({
			message: "What should the commit message be?",
			defaultValue: DEFAULT_MESSAGE,
			placeholder: DEFAULT_MESSAGE,
		});

		return { gitInit: message || DEFAULT_MESSAGE };
	},

	async execute(config) {
		if (config.gitInit === false) return SKIP;

		const message =
			typeof config.gitInit === "string" ? config.gitInit : DEFAULT_MESSAGE;

		await runGitInit(String(config.path), message);
		return SKIP;
	},
});

export default gitInitStep;
