export interface App {
	name: string;
	framework: string;
	client?: boolean;
	port?: number;
}

export interface Draft {
	values: Record<string, string>;
	lists: Record<string, string[]>;
	apps?: App[];
}

interface NameRules {
	pattern?: string;
	reserved?: string;
}

interface Facts {
	limit: number;
	slug: NameRules;
	app: NameRules;
	web: string[];
	backend: string[];
	nativeHosts: string[];
}

export function impliedPlatforms(values: Draft["values"]) {
	const implied = ["web", "mobile"].filter((key) => values[key]);
	return implied.length ? implied : ["web"];
}

function inside(path: string) {
	if (/^(?:[-/\\]|[a-z]:)/i.test(path)) return false;

	for (const separator of [/\//, /[/\\]/]) {
		const parts: string[] = [];
		for (const segment of path.split(separator)) {
			if (!segment || segment === ".") continue;
			if (segment === "..") {
				if (!parts.pop()) return false;
			} else parts.push(segment);
		}

		if (!parts.length || parts[0]?.toLowerCase() === "forge.json") return false;
	}

	return true;
}

export function projectSlug({ name = "", slug }: Draft["values"]) {
	return (
		slug ??
		name
			.toLowerCase()
			.replace(/[^\w\s-]/g, "")
			.replace(/[\s_-]+/g, "-")
			.replace(/^-|-$/g, "")
	);
}

const aliases: Record<string, string> = {
	authentication: "auth",
	nativeStyleFramework: "native-style",
	emailProvider: "email",
};

function quote(value: string) {
	return /^[\w./+=-]+$/.test(value)
		? value
		: `'${value.replaceAll("'", "'\\''")}'`;
}

function projectIssue(values: Draft["values"], { limit, slug: rules }: Facts) {
	const { name = "", path } = values;
	if (!name || [...name].length > limit)
		return {
			field: "name",
			message: `Enter a project name of up to ${limit} characters.`,
		};

	const scope = projectSlug(values);
	if (
		scope.length > limit ||
		!new RegExp(rules.pattern ?? "").test(scope) ||
		rules.reserved?.split(" ").includes(scope) ||
		["favicon.ico", "node_modules"].includes(scope)
	)
		return {
			field: "slug",
			message:
				"Choose a valid, unreserved npm slug starting with a lowercase letter or number.",
		};

	if (!inside(path ?? scope))
		return {
			field: "path",
			message:
				"Choose a relative path to a new directory inside the working directory.",
		};
}

function appIssue(
	{ values: v, apps = [], lists }: Draft,
	standalone: boolean,
	facts: Facts,
) {
	if (!v.web && !v.mobile)
		return { field: "platforms", message: "Select at least one platform." };

	if (!v.web && apps.length)
		return {
			field: "platforms",
			message: "Enable Web or remove the secondary web apps.",
		};

	const rules = facts.app;
	const pattern = new RegExp(rules.pattern ?? "");
	const names = new Set(rules.reserved?.split(" "));

	let port = v.web === "react-router" ? 5173 : 3000;
	const ports = new Set([port]);
	if (standalone) ports.add(3001);
	if (
		v.emailProvider !== "none" &&
		(v.emailProvider ||
			standalone ||
			lists.addons?.includes("worker") ||
			facts.web.includes("api"))
	)
		ports.add(3883);

	for (const [index, name] of [
		v.webName ?? "web",
		...apps.map((app) => app.name),
	].entries()) {
		const app = apps[index - 1];
		if (name === "github-deploy" && lists.addons?.includes("github-deploy"))
			return {
				field: app ? "appName" : "webName",
				index: index - 1,
				message:
					"Rename the github-deploy web app before adding the GitHub Deploy addon.",
			};

		if (!pattern.test(name) || names.has(name))
			return {
				field: app ? "appName" : "webName",
				index: index - 1,
				message:
					"Use a unique, unreserved app name starting with a lowercase letter. Use lowercase letters, numbers and hyphens.",
			};

		names.add(name);
		if (!app) continue;

		port += 1;
		if (port === 3001) port += 1;
		const actual = app.port ?? port;
		if (
			ports.has(actual) ||
			!Number.isInteger(actual) ||
			actual < 1 ||
			actual > 65535
		)
			return {
				field: "port",
				index: index - 1,
				message: "Choose an unused port from 1 to 65535.",
			};

		ports.add(actual);
	}
}

export function validateDraft(draft: Draft, facts: Facts) {
	const { values: v, lists } = draft;

	const webSlots = v.web ? facts.web : [];
	const standalone = v.backend !== "self" && v.backend !== "none";
	const slots = standalone ? facts.backend : webSlots;
	const host = slots.includes("auth");

	const problem = projectIssue(v, facts) ?? appIssue(draft, standalone, facts);
	if (problem) return problem;

	if (v.catalogs && v.packageManager !== "pnpm")
		return {
			field: "catalogs",
			message:
				"pnpm catalogs require pnpm. Choose Forge default or switch package managers.",
		};

	if (
		v.nativeStyleFramework &&
		v.nativeStyleFramework !== "none" &&
		(!v.mobile || !facts.nativeHosts.includes(v.mobile))
	)
		return {
			field: "nativeStyleFramework",
			message:
				"NativeWind requires Expo. Enable Mobile or change mobile styling.",
		};

	if (v.style && v.style !== "none" && !v.web)
		return { field: "style", message: "Web styling needs a web app." };

	if (v.uiLibrary && (!v.web || v.style === "none"))
		return {
			field: "uiLibrary",
			message: "A UI library needs a web app with styling.",
		};

	if (v.backend === "elysia") {
		const clients = [
			v.web,
			...(draft.apps ?? [])
				.filter((app) => app.client)
				.map((app) => app.framework),
		];

		if (
			v.mobile ||
			clients.some((id) => id && id !== "nextjs" && id !== "tanstack-router")
		)
			return {
				field: "backend",
				message: "Elysia supports Next.js and TanStack Router clients.",
			};

		if (
			lists.authMethods?.some((id) => id !== "email-password") ||
			lists.authPlugins?.length
		)
			return {
				field: "backend",
				message: "Elysia supports email and password without auth plugins.",
			};
	}

	if (v.backend === "self" && !webSlots.includes("api"))
		return {
			field: "backend",
			message:
				"Choose a separate backend or a web framework that can host the API.",
		};

	if (v.rpc && v.rpc !== "none" && !slots.includes(v.rpc))
		return {
			field: "rpc",
			message: "Choose a backend that supports this RPC provider.",
		};

	const database = v.database ?? (v.backend === "none" ? undefined : "mysql");
	const provider = v.databaseProvider;
	if (
		provider &&
		provider !== "none" &&
		!(database === "mysql"
			? provider === "planetscale"
			: database === "sqlite"
				? provider === "turso"
				: database === "postgresql" && provider !== "turso")
	)
		return {
			field: "databaseProvider",
			message: "Choose a provider that hosts the selected database.",
		};

	if (database === "none" && v.orm && v.orm !== "none")
		return { field: "orm", message: "Choose a database for the ORM." };

	const orm =
		v.orm ?? (database && database !== "none" ? "drizzle" : undefined);

	if (lists.addons?.includes("production-check")) {
		const supported =
			v.backend === "hono"
				? v.web === "nextjs" || v.web === "tanstack-router"
				: v.web === "nextjs" && !standalone;

		if (!supported || v.mobile || draft.apps?.length)
			return {
				field: "addons",
				message:
					"Production Check needs one Next.js or TanStack Router app with Hono, or one self-hosted Next.js app.",
			};
	}

	if (lists.addons?.includes("redis-cache") && v.backend !== "hono")
		return {
			field: "addons",
			message: "Choose Hono as the backend to use Redis Cache.",
		};

	if (
		lists.addons?.includes("local-services") &&
		!lists.addons.includes("redis-cache") &&
		(database !== "postgresql" || provider !== "none")
	)
		return {
			field: "addons",
			message:
				"Choose PostgreSQL with no database provider or select Redis Cache to use Local Services.",
		};

	const singleHonoApi =
		v.packageManager === "pnpm" &&
		v.web === "tanstack-router" &&
		v.backend === "hono" &&
		!draft.apps?.length &&
		!v.mobile &&
		!v.desktop &&
		v.rpc === "none" &&
		!lists.addons?.includes("worker") &&
		(!v.emailProvider || v.emailProvider === "none");

	const providers = lists.addons?.filter(
		(id) =>
			id === "cloudflare-api" ||
			id === "expo-eas" ||
			id === "fly-api" ||
			id === "railway-api" ||
			id === "vercel-web",
	);

	if (providers && providers.length > 1)
		return {
			field: "addons",
			message:
				"Choose only one deployment provider from Cloudflare API, Expo EAS, Fly.io API, Railway API and Vercel Web.",
		};

	const deployment = providers?.[0];
	if (
		lists.addons?.includes("github-deploy") &&
		(!lists.addons.includes("github-ci") || !deployment)
	)
		return {
			field: "addons",
			message:
				"Select GitHub CI and one deployment provider to use GitHub Deploy.",
		};

	if (deployment === "expo-eas" && v.mobile !== "expo")
		return {
			field: "addons",
			message: "Expo EAS requires Expo. Enable Mobile or remove Expo EAS.",
		};

	if (
		(deployment === "fly-api" || deployment === "railway-api") &&
		!lists.addons?.includes("docker-api")
	)
		return {
			field: "addons",
			message: `Select Docker API to use ${deployment === "fly-api" ? "Fly.io" : "Railway"} API.`,
		};

	if (lists.addons?.includes("cloudflare-api"))
		if (
			!singleHonoApi ||
			database !== "none" ||
			(v.authentication && v.authentication !== "none") ||
			lists.addons.some((id) => id === "docker-api" || id === "redis-cache")
		)
			return {
				field: "addons",
				message:
					"Cloudflare API needs pnpm, one TanStack Router app and Hono without RPC, storage, auth, email, Redis, Docker API or a worker.",
			};

	if (lists.addons?.includes("docker-api")) {
		const plain =
			database === "none" && (!v.authentication || v.authentication === "none");

		const withAuth =
			database === "postgresql" &&
			provider === "none" &&
			orm === "drizzle" &&
			(!v.authentication || v.authentication === "better-auth");

		if (
			!singleHonoApi ||
			lists.authMethods?.some(
				(method) => method === "magic-link" || method === "email-otp",
			) ||
			(!plain && !withAuth)
		)
			return {
				field: "addons",
				message:
					"Docker API needs pnpm, one TanStack Router app and Hono without RPC, email or a worker. Choose no database, or Better Auth with Drizzle and PostgreSQL without a hosted provider.",
			};
	}

	if (v.authentication === "workos") {
		if (v.web !== "nextjs" || v.mobile || draft.apps?.length)
			return {
				field: "authentication",
				message: "WorkOS requires a single Next.js web app without mobile.",
			};

		if (lists.addons?.includes("worker"))
			return { field: "addons", message: "Remove the worker to use WorkOS." };

		if (standalone)
			return {
				field: "backend",
				message: "Choose Same app so Next.js can host WorkOS.",
			};

		if (database && database !== "none")
			return {
				field: "database",
				message: "Set Database to None for WorkOS.",
			};

		if (v.rpc !== "none" && (v.rpc || v.backend !== "none"))
			return { field: "rpc", message: "Set RPC to None for WorkOS." };

		if (lists.authMethods || lists.authPlugins?.length)
			return {
				field: lists.authMethods ? "authMethods" : "authPlugins",
				message: "Use the default sign-in methods and plugins for WorkOS.",
			};
	}

	const auth = host && orm && orm !== "none";
	if (v.authentication === "better-auth" && !auth)
		return {
			field: "authentication",
			message: "Better Auth needs an API host, a database and an ORM.",
		};

	if (lists.addons?.includes("vercel-web")) {
		if (
			v.packageManager !== "pnpm" ||
			v.web !== "nextjs" ||
			standalone ||
			v.mobile ||
			draft.apps?.length ||
			lists.addons.includes("worker")
		)
			return {
				field: "addons",
				message:
					"Vercel Web needs pnpm and one self-hosted Next.js app without a worker.",
			};

		if (v.rpc !== "none" && (v.rpc || v.backend !== "none"))
			return {
				field: "rpc",
				message: "Choose None for RPC to use Vercel Web.",
			};

		const plain =
			(!database || database === "none") &&
			(!v.authentication || v.authentication === "none");

		const authenticated =
			database === "postgresql" &&
			orm === "drizzle" &&
			(!v.authentication || v.authentication === "better-auth");

		if (!plain && !authenticated)
			return {
				field: "addons",
				message:
					"For Vercel Web, use Better Auth with Drizzle and PostgreSQL or leave out auth and the database.",
			};
	}

	const methods = lists.authMethods;
	const plugins = lists.authPlugins ?? [];
	if ((methods || plugins.length) && (!auth || v.authentication === "none"))
		return {
			field: methods ? "authMethods" : "authPlugins",
			message: "Sign-in methods and plugins require Better Auth.",
		};

	if (methods?.length === 0)
		return {
			field: "authMethods",
			message: "Choose a sign-in method or use the default sign-in methods.",
		};

	if (methods?.includes("passkey") && (!v.web || methods.length === 1))
		return {
			field: "authMethods",
			message: "Passkeys need a web app and another sign-in method.",
		};

	const email = methods?.some(
		(id) => id === "magic-link" || id === "email-otp",
	);

	if (email && v.emailProvider === "none")
		return {
			field: "emailProvider",
			message: "Magic links and email OTP need an email provider.",
		};

	if (email && plugins.includes("two-factor"))
		return {
			field: "authPlugins",
			message:
				"Two-factor authentication conflicts with magic links and email OTP.",
		};

	if (
		plugins.some((id) => id === "username" || id === "two-factor") &&
		!(methods ? methods.includes("email-password") : standalone || v.mobile)
	)
		return {
			field: "authPlugins",
			message:
				"Username and two-factor plugins require email and password sign-in.",
		};
}

export function exportDraft(
	{ values, lists, apps }: Draft,
	flags: ReadonlySet<string>,
	version: string,
) {
	const config = {
		...values,
		...lists,
		webApps: apps,
	};

	const prefix = `pnpm dlx @ryuugg/forge@${version} create`;
	const args = ["--yes"];
	let needsFile =
		Object.keys(lists).length > 0 ||
		apps?.length === 0 ||
		!!apps?.some((app) => app.port !== undefined || app.client === false);

	for (const [key, value] of Object.entries(values)) {
		const flag = `--${aliases[key] ?? key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
		if (!flags.has(flag)) needsFile = true;
		args.push(`${flag}${value.startsWith("-") ? "=" : " "}${quote(value)}`);
	}

	for (const app of apps ?? [])
		args.push(
			`--web ${quote(`${app.name}=${app.framework}${app.client ? "+client" : ""}`)}`,
		);

	return {
		json: `${JSON.stringify(config, null, 2)}\n`,
		needsFile,
		text: `${prefix} ${needsFile ? "--config forge.json" : args.join(" ")}`,
	};
}
