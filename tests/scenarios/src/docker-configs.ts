export const dockerBase = {
	packageManager: "pnpm",
	web: "tanstack-router",
	backend: "hono",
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
