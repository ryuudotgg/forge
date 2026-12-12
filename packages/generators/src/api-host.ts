import {
	type AppConfig,
	ForgeError,
	type FrameworkDefinition,
	type PackageConfig,
} from "@ryuugg/core";
import {
	type ForgeConfig,
	mobileFrameworks,
	type RpcProvider,
	rpcProviders,
	webFrameworks,
} from "./config";
import { standaloneBackendInPlay } from "./origins";
import { rpcDescriptors } from "./rpc";
import { primaryWebAppName } from "./web-apps";

export type ApiHost = "server" | "web";

export interface ApiHostConsumer {
	readonly id: string;
	readonly name: string;
	readonly slot: string;
}

export function resolveApiHost(
	config: ForgeConfig,
	slot: string,
	frameworks: ReadonlyArray<FrameworkDefinition>,
): ApiHost | undefined {
	const backend = frameworks.find((entry) => entry.id === config.backend);
	if (backend?.slots.includes(slot)) return "server";
	if (config.backend !== undefined && config.backend !== "self")
		return undefined;

	const web = frameworks.find((entry) => entry.id === config.web);
	return web?.slots.includes(slot) ? "web" : undefined;
}

export function apiHostFramework(config: ForgeConfig): string | undefined {
	return config.backend === undefined || config.backend === "self"
		? config.web
		: config.backend;
}

const apiSlots = ["api", "trpc", "orpc", "auth"] as const;
export function isApiHostModule(
	config: ForgeConfig,
	module: AppConfig | PackageConfig,
): boolean {
	return (
		module.type === "app" &&
		module.framework === apiHostFramework(config) &&
		apiSlots.some((slot) => module.slots[slot] !== undefined)
	);
}

export function apiHostModule(config: ForgeConfig): string | undefined {
	if (standaloneBackendInPlay(config) !== undefined) return "server";
	return config.web === undefined ? undefined : primaryWebAppName(config);
}

export function apiHostError(
	config: ForgeConfig,
	consumer: ApiHostConsumer,
	frameworks: ReadonlyArray<FrameworkDefinition>,
): ForgeError | undefined {
	if (resolveApiHost(config, consumer.slot, frameworks) !== undefined)
		return undefined;

	if (
		config.backend === undefined &&
		config.web === undefined &&
		config.mobile === undefined
	)
		return undefined;

	const web = frameworks.find((entry) => entry.id === config.web);
	return new ForgeError({
		message: `${consumer.name} needs a backend. ${web?.name ?? "The selected web framework"} can't host it; add a backend framework.`,
	});
}

export function rpcConsumer(id: RpcProvider): ApiHostConsumer {
	return { id, name: rpcProviders.label(id), slot: id };
}

export function rpcProviderError(
	config: ForgeConfig,
	id: RpcProvider,
	frameworks: ReadonlyArray<FrameworkDefinition>,
): ForgeError | undefined {
	const host = apiHostFramework(config);
	const support = rpcDescriptors[id].support;
	const unsupported = (frameworkName: string) =>
		new ForgeError({
			message: `${rpcProviders.label(id)} does not support ${frameworkName} yet.`,
		});

	const failure = apiHostError(config, rpcConsumer(id), frameworks);
	if (failure !== undefined) return failure;

	if (
		config.web !== undefined &&
		config.web !== host &&
		!support.clients[config.web]
	)
		return unsupported(webFrameworks.label(config.web));

	if (config.mobile === "expo" && !support.clients.expo)
		return unsupported(mobileFrameworks.label(config.mobile));

	return undefined;
}
