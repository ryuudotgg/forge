import {
	LONG_RUNNING_TIMEOUT_MS,
	type PackageManager,
	packageManagerCommand,
	Subprocess,
} from "@ryuugg/core";
import { Cause, Exit, Option } from "effect";
import { warnFailed } from "../../outcome";
import { confirm } from "../../prompt";
import { runCliEffect } from "../../runtime";
import { progress } from "../../utils/progress";
import { defineStep, SKIP } from "../types";
import { initRepository } from "./git-init";

function installDeps(
	cmd: ReturnType<typeof packageManagerCommand>,
	dir: string,
) {
	return Subprocess.run({
		command: cmd,
		args: ["install"],
		cwd: dir,
		timeoutMs: LONG_RUNNING_TIMEOUT_MS,
		outputMode: "pipe",
	});
}

async function runInstall(
	pm: PackageManager,
	cmd: ReturnType<typeof packageManagerCommand>,
	dir: string,
) {
	const s = progress();
	s.start("We're installing your dependencies...");

	const exit = await runCliEffect(installDeps(cmd, dir));
	if (Exit.isFailure(exit)) {
		s.stop("We couldn't install your dependencies.");

		if (Option.isNone(Cause.findErrorOption(exit.cause)))
			console.error(Cause.squash(exit.cause));

		warnFailed(
			`The ${pm} install didn't finish, so run it yourself inside the project when you're ready.`,
		);

		return false;
	}

	s.stop("We've installed your dependencies!");
	return true;
}

function installed(succeeded: boolean) {
	return succeeded ? { dependenciesInstalled: true } : SKIP;
}

const installDepsStep = defineStep({
	id: "installDeps",
	group: "outro",
	configKey: null,
	flags: ["--no-install"],

	shouldRun: () => true,

	async decide(config) {
		if (config.installDeps !== undefined) return {};

		const installDeps = await confirm({
			message: `Do you want to install dependencies with ${config.packageManager ?? "pnpm"}?`,
			active: "Yes",
			inactive: "No",
		});

		return { installDeps };
	},

	async execute(config) {
		if (config.installDeps === false) return SKIP;

		if (config.gitInit !== false && config.addons?.includes("lefthook"))
			await runCliEffect(initRepository(String(config.path)));

		const pm = config.packageManager ?? "pnpm";
		return installed(
			await runInstall(pm, packageManagerCommand(pm), String(config.path)),
		);
	},
});

export default installDepsStep;
