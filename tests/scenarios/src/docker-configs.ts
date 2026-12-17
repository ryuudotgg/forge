export const plainHono = {
	packageManager: "pnpm",
	web: "tanstack-router",
	backend: "hono",
};

export const dockerBase = {
	...plainHono,
	rpc: "none",
	database: "none",
	orm: "none",
	authentication: "none",
	addons: ["docker-api"],
};

export const dockerProjects = [
	dockerBase,
	{
		...dockerBase,
		authentication: "better-auth",
		authMethods: ["email-password"],
		orm: "drizzle",
		database: "postgresql",
		addons: ["docker-api", "production-check"],
	},
];

export const railwayProjects = dockerProjects.map((config) => ({
	...config,
	addons: [...config.addons, "railway-api"],
}));

export const flyProjects = dockerProjects.map((config) => ({
	...config,
	addons: [...config.addons, "fly-api"],
}));

const database = { ...dockerBase, database: "postgresql", orm: "drizzle" };

export const composeProjects = [
	{
		services: ["postgres"],
		config: { ...database, addons: ["local-services"] },
	},
	{
		services: ["redis"],
		config: {
			...dockerBase,
			addons: ["docker-api", "redis-cache", "local-services"],
		},
	},
	{
		services: ["postgres", "redis"],
		config: { ...database, addons: ["redis-cache", "local-services"] },
	},
];
