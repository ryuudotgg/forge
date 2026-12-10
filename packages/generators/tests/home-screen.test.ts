import { describe, expect, it } from "vitest";
import { type ForgeConfig, type WebFramework, webFrameworks } from "../src";
import { plannedProject } from "./planner-harness";

const layouts: {
	readonly [Framework in WebFramework]: {
		readonly backend: "self" | "hono";
		readonly route: string;
		readonly home: string;
		readonly components: string;
	};
} = {
	nextjs: {
		backend: "self",
		route: "apps/web/app/page.tsx",
		home: "apps/web/app/page.tsx",
		components: "apps/web/components",
	},
	"react-router": {
		backend: "self",
		route: "apps/web/app/routes/home.tsx",
		home: "apps/web/app/components/home.tsx",
		components: "apps/web/app/components",
	},
	"tanstack-router": {
		backend: "hono",
		route: "apps/web/src/routes/index.tsx",
		home: "apps/web/src/components/home.tsx",
		components: "apps/web/src/components",
	},
	"tanstack-start": {
		backend: "self",
		route: "apps/web/src/routes/index.tsx",
		home: "apps/web/src/components/home.tsx",
		components: "apps/web/src/components",
	},
};

const managedHomes = webFrameworks.ids.filter((web) => web !== "nextjs");

const calls = {
	trpc: ['import { api } from "../trpc/react";', "api.health.useQuery()"],
	orpc: [
		'import { orpc } from "../orpc/client";',
		"useQuery(orpc.health.queryOptions())",
	],
} as const;

const auth = {
	authentication: "better-auth",
	orm: "drizzle",
	database: "sqlite",
} as const satisfies Partial<ForgeConfig>;

function configFor(
	web: WebFramework,
	rpc?: "trpc" | "orpc",
	extra: Partial<ForgeConfig> = {},
): ForgeConfig {
	return {
		slug: "acme",
		name: "Acme",
		platforms: ["web"],
		web,
		backend: layouts[web].backend,
		...(rpc === undefined ? {} : { rpc }),
		...extra,
	};
}

type Plan = Awaited<ReturnType<typeof plannedProject>>;

function writeOf(plan: Plan, path: string) {
	const write = plan.writes.find((candidate) => candidate.path === path);
	if (write === undefined) throw new Error(`Missing Planned Write: ${path}`);
	return write;
}

describe("home screen", () => {
	it.each(
		webFrameworks.ids.flatMap((web) =>
			(["trpc", "orpc"] as const).map((rpc) => ({ web, rpc })),
		),
	)("renders the $rpc health status on a $web home", async ({ web, rpc }) => {
		const plan = await plannedProject(configFor(web, rpc));
		const { components, home } = layouts[web];

		const page = writeOf(plan, home).content;
		expect(page).toContain(
			`import { ApiStatus } from "${web === "nextjs" ? "../components" : "."}/api-status";`,
		);

		expect(page).toContain("<ApiStatus />");

		const status = writeOf(plan, `${components}/api-status.tsx`);
		expect(status.update).toBe("starter");
		expect(status.group).toBeUndefined();
		expect(status.content).toContain("export function ApiStatus() {");

		for (const fragment of calls[rpc])
			expect(status.content).toContain(fragment);

		for (const fragment of calls[rpc === "trpc" ? "orpc" : "trpc"])
			expect(status.content).not.toContain(fragment);

		expect(status.content).toContain("health.data.status");
	});

	it.each(managedHomes)(
		"keeps the %s home route managed and the same for every stack",
		async (web) => {
			const { home, route } = layouts[web];
			const bare = await plannedProject(configFor(web));
			const full = await plannedProject(configFor(web, "orpc", auth));

			expect(writeOf(full, route).update).toBeUndefined();
			expect(writeOf(full, route).content).toBe(writeOf(bare, route).content);
			expect(writeOf(full, route).content).toContain(
				'import { Home } from "../components/home";',
			);

			expect(writeOf(full, home)).toMatchObject({ update: "starter" });
			expect(writeOf(full, home).group).toBeUndefined();
		},
	);

	it("keeps the Next.js home page a starter", async () => {
		const plan = await plannedProject(configFor("nextjs", "trpc"));

		expect(writeOf(plan, layouts.nextjs.home).update).toBe("starter");
		expect(
			plan.writes.some((write) => write.path.endsWith("components/home.tsx")),
		).toBe(false);
	});

	it("leaves the health status out without an RPC provider", async () => {
		const plan = await plannedProject(configFor("tanstack-start"));

		expect(writeOf(plan, layouts["tanstack-start"].home).content).not.toContain(
			"ApiStatus",
		);

		expect(
			plan.writes.some((write) => write.path.endsWith("api-status.tsx")),
		).toBe(false);
	});

	it("keeps secondary apps to their heading", async () => {
		const plan = await plannedProject(
			configFor("nextjs", "trpc", {
				...auth,
				webApps: [{ name: "site", framework: "react-router", client: true }],
			}),
		);

		const home = writeOf(plan, "apps/site/app/components/home.tsx").content;
		expect(home).toContain(">Acme</h1>");
		expect(home).not.toContain("ApiStatus");
		expect(home).not.toContain("/sign-in");
		expect(
			plan.writes.some(
				(write) => write.path === "apps/site/app/components/api-status.tsx",
			),
		).toBe(false);
	});

	it("links home to the sign in screen only with Better Auth", async () => {
		const { home } = layouts["react-router"];
		const withAuth = await plannedProject(
			configFor("react-router", undefined, auth),
		);

		expect(writeOf(withAuth, home).content).toContain('href="/sign-in"');

		const withoutAuth = await plannedProject(configFor("react-router"));
		expect(writeOf(withoutAuth, home).content).not.toContain("/sign-in");
	});
});
