import { log, spinner } from "@clack/prompts";
import { asks } from "../run";

export interface Progress {
	start(message: string): void;
	stop(message: string): void;
}

export function progress(): Progress {
	if (asks()) return spinner();

	return {
		start: (message) => log.step(message),
		stop: (message) => log.step(message),
	};
}
