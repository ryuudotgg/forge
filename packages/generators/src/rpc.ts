import type { ForgeConfig, RpcProvider, WebFramework } from "./config";

export type RpcClientFramework = WebFramework | "expo";

export interface RpcDescriptor {
	readonly client: { readonly component: string; readonly module: string };
	readonly support: {
		readonly clients: Readonly<Record<RpcClientFramework, boolean>>;
	};
}

export const rpcDescriptors: { readonly [Id in RpcProvider]: RpcDescriptor } = {
	trpc: {
		client: { component: "TRPCReactProvider", module: "@/trpc/react" },
		support: {
			clients: {
				nextjs: true,
				"react-router": true,
				"tanstack-router": true,
				"tanstack-start": true,
				expo: true,
			},
		},
	},
	orpc: {
		client: { component: "ORPCReactProvider", module: "@/orpc/react" },
		support: {
			clients: {
				nextjs: true,
				"react-router": true,
				"tanstack-router": true,
				"tanstack-start": true,
				expo: true,
			},
		},
	},
};

export function rpcDescriptor(config: ForgeConfig): RpcDescriptor | undefined {
	return config.rpc === undefined ? undefined : rpcDescriptors[config.rpc];
}
