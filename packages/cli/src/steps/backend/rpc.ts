import {
	builtins,
	resolveApiHost,
	rpcConsumer,
	rpcProviderError,
	rpcProviders,
} from "@ryuugg/generators";
import { select } from "../../prompt";
import type { Choices } from "../../utils/choices";
import { listAnd } from "../../utils/list";
import { webAppLabels } from "../../utils/web-apps";
import { defineStep, SKIP } from "../types";

function rpcOptions<Id extends string>(
	providers: Choices<Id>,
): Array<{ label: string; value: Id | "none" }> {
	return [
		...providers.ids
			.filter((id) => providers.available(id))
			.map((id) => ({ label: providers.label(id), value: id })),
		{ label: "None", value: "none" },
	];
}

export default defineStep({
	id: "rpc",
	group: "backend",
	configKey: "rpc",

	dependencies: ["backend", "webApps"],

	shouldRun: (config) =>
		config.backend !== "convex" &&
		(config.rpc !== undefined ||
			(!!config.backend &&
				rpcProviders.availableIds.some(
					(id) =>
						resolveApiHost(
							config,
							rpcConsumer(id).slot,
							builtins.frameworks,
						) !== undefined,
				))),

	validate: (value, config) => {
		const id = rpcProviders.normalize(value);
		if (id === undefined) return;

		const failure = rpcProviderError(config, id, builtins.frameworks);
		if (failure !== undefined) throw failure;
	},

	async execute(config) {
		const apps = webAppLabels(config);

		const rpc = await select({
			message:
				apps.length !== 0
					? `Do you want to use an RPC API with ${listAnd.format(apps)}?`
					: "Do you want to use an RPC API?",
			options: rpcOptions(rpcProviders),
		});

		if (rpc === "none") return SKIP;

		return rpc;
	},
});
