import { outro } from "@clack/prompts";
import { firstCommands, resolveForgeConfig } from "@ryuugg/generators";
import { succeed } from "../outcome";
import { asks } from "../run";
import { shellArgument } from "../utils/completion";
import { listAnd } from "../utils/list";
import { rainbow } from "../utils/rainbow";
import { defineStep, SKIP } from "./types";

const outroStep = defineStep({
	id: "outro",
	group: "outro",
	schema: null,
	configKey: null,

	shouldRun: () => true,

	async execute(config, interactive) {
		const path = String(config.path);
		const commands = firstCommands(resolveForgeConfig(config), {
			dependenciesInstalled: config.dependenciesInstalled === true,
		});

		const next = `Run "cd ${shellArgument(path)}", then ${listAnd.format(commands.map(({ command }) => `"${command}"`))}, in that order. README.md explains each one.`;
		const nextCommand = [
			`cd ${shellArgument(path)}`,
			...commands.map(({ command }) => command),
		].join(" && ");

		if (interactive && asks()) {
			succeed(next, nextCommand);
			outro(`You've forged a ${rainbow("MYTHIC")} grade project!`);
			return;
		}

		succeed(`We created ${config.name} in ${path}. ${next}`, nextCommand);
		return SKIP;
	},
});

export default outroStep;
