import { log, outro } from "@clack/prompts";
import { firstCommands, resolveForgeConfig } from "@ryuugg/generators";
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
		}).map(({ command }) => `"${command}"`);

		const next = `Run "cd ${shellArgument(path)}", then ${listAnd.format(commands)}, in that order. README.md explains each one.`;
		if (interactive) {
			log.success(next);
			outro(`You've forged a ${rainbow("MYTHIC")} grade project!`);
			return;
		}

		log.success(`We created ${config.name} in ${path}. ${next}`);
		return SKIP;
	},
});

export default outroStep;
