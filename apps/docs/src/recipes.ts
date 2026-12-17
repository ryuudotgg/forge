export interface Preset {
	name: string;
	packageManager: string;
	backend: string;
	database: string;
	authentication: string;
	emailProvider: string;
	addons: string[];
	web?: string;
	webApps?: { name: string; framework: string; client: boolean }[];
	mobile?: string;
	nativeStyleFramework?: string;
}

const common = {
	packageManager: "pnpm",
	database: "none",
	authentication: "none",
	emailProvider: "none",
	addons: [],
};

export const recipes = [
	{
		config: { name: "studio", web: "nextjs", backend: "self", ...common },
		layout: ["apps/web/app/api/trpc/", "packages/trpc/", "packages/ui/"],
	},
	{
		config: {
			name: "portal",
			web: "tanstack-router",
			webApps: [{ name: "admin", framework: "nextjs", client: true }],
			backend: "hono",
			...common,
		},
		layout: [
			"apps/web/",
			"apps/admin/",
			"apps/server/",
			"packages/trpc/",
			"packages/ui/",
		],
	},
	{
		config: {
			name: "pocket",
			mobile: "expo",
			nativeStyleFramework: "nativewind",
			backend: "hono",
			...common,
		},
		layout: ["apps/mobile/", "apps/server/", "packages/trpc/"],
	},
] satisfies {
	config: Preset;
	layout: string[];
}[];
