import {
	type DerivedTextFileContribution,
	derivedTextFile,
	ForgeError,
	type FrameworkDefinition,
	type PackageManagerId,
	type PlannedProject,
	type PlannedProjectModule,
} from "@ryuugg/core";
import { Effect, Schema } from "effect";
import { authSocialProviders } from "../auth/methods";
import { authPluginEnvEntries, resolveAuthPlugins } from "../auth/plugins";
import { authMethods, type ForgeConfig, hasAddon } from "../config";
import { resolveDatabaseProvider } from "../data/providers";
import {
	standaloneApiOrigin,
	standaloneBackendDevPort,
	standaloneBackendKey,
	webDevOrigin,
} from "../origins";
import { pmDlx, pmRun, pmRunIn } from "../pm";
import { redisUrl } from "../required-env";
import type { ResolvedForgeConfig } from "../resolved-config";
import { localServiceNames } from "../tooling/availability";
import { deploymentTarget } from "../tooling/deploy-targets";
import { productionFields } from "../tooling/production-check";
import { vercelConfig } from "../tooling/vercel-web";
import { versions } from "../versions";
import { primaryWebAppName, webAppPlacements } from "../web-apps";

const listAnd = new Intl.ListFormat("en", { type: "conjunction" });

export type FirstCommandKind = "install" | "database" | "dev";

export interface FirstCommand {
	readonly command: string;
	readonly kind: FirstCommandKind;
}

type FirstCommandConfig = Pick<
	ResolvedForgeConfig,
	"database" | "databaseProvider" | "orm" | "pm" | "slug"
>;

function firstCommandPurpose(kind: FirstCommandKind, config: ForgeConfig) {
	switch (kind) {
		case "install":
			return "installs the dependencies.";

		case "database": {
			const urls = resolveDatabaseProvider(config).envVars.filter(
				(variable) => variable.format === "url",
			);

			if (urls.length === 0)
				return "creates the tables in the project's local SQLite database.";

			const names = listAnd.format(urls.map(({ name }) => `\`${name}\``));
			return urls.length === 1
				? `pushes the schema in \`packages/db\` to the database ${names} in \`.env\` points at, so set it to a running database first.`
				: `pushes the schema in \`packages/db\` to the database ${names} in \`.env\` point at, so set them to a running database first.`;
		}

		case "dev":
			return "starts every app in development.";
	}
}

const otherScripts: ReadonlyArray<{
	readonly script: string;
	readonly purpose: string;
}> = [
	{ script: "typecheck", purpose: "checks types across the workspace." },
	{ script: "check", purpose: "runs the lint and format checks." },
	{ script: "check:fix", purpose: "fixes what the linter and formatter can." },
	{
		script: "check:ws",
		purpose: "checks that the workspace packages agree with each other.",
	},
	{ script: "test", purpose: "runs the tests." },
	{ script: "build", purpose: "builds every app and package." },
];

function pushesToDatabase(config: FirstCommandConfig) {
	if (config.orm === undefined) return false;

	return (
		config.orm !== "prisma" ||
		resolveDatabaseProvider(config).prisma.configTemplate !== "turso"
	);
}

export function firstCommands(
	config: FirstCommandConfig,
	options: { readonly dependenciesInstalled?: boolean } = {},
): ReadonlyArray<FirstCommand> {
	const pm = config.pm;

	const database: ReadonlyArray<FirstCommand> = !pushesToDatabase(config)
		? []
		: [
				{
					kind: "database",
					command: pmRunIn(
						pm,
						{ name: `@${config.slug}/db`, path: "packages/db" },
						"push",
					),
				},
			];

	const commands: ReadonlyArray<FirstCommand> = [
		{ kind: "install", command: `${pm} install` },
		...database,
		{ kind: "dev", command: pmRun(pm, "dev") },
	];

	return options.dependenciesInstalled === true
		? commands.filter((command) => command.kind !== "install")
		: commands;
}

export function readmeFile(
	config: ResolvedForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition>,
): DerivedTextFileContribution {
	return derivedTextFile(
		"README.md",
		(project) =>
			Effect.map(readPackages(project), (packages) =>
				renderReadme(config, frameworks, project, packages),
			),
		{ update: "starter" },
	);
}

const PackageJson = Schema.fromJsonString(
	Schema.Struct({
		name: Schema.optional(Schema.String),
		scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
	}),
);

type PackageJson = typeof PackageJson.Type;

function readPackageJson(project: PlannedProject, path: string) {
	const content = project.files.get(path);
	if (content === undefined) return Effect.succeed<PackageJson>({});

	return Schema.decodeUnknownEffect(PackageJson)(content).pipe(
		Effect.mapError(
			() =>
				new ForgeError({
					path,
					message: `${path} isn't a valid package.json, so the root addon can't write README.md.`,
				}),
		),
	);
}

interface ReadmePackages {
	readonly root: PackageJson;
	readonly modules: ReadonlyMap<string, PackageJson>;
}

function readPackages(project: PlannedProject) {
	return Effect.gen(function* () {
		const modules = new Map<string, PackageJson>();
		for (const module of project.modules)
			modules.set(
				module.root,
				yield* readPackageJson(project, `${module.root}/package.json`),
			);

		const root = yield* readPackageJson(project, "package.json");
		return { root, modules } satisfies ReadmePackages;
	});
}

function renderReadme(
	config: ResolvedForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition>,
	project: PlannedProject,
	packages: ReadmePackages,
): string {
	const pm = config.pm;

	const sections = [
		`# ${config.name}`,
		appsSection(config, frameworks, project.modules),
		packagesSection(project.modules, packages.modules),
		environmentSection(config, project.files.get(".env.example")),
		config.authentication === "workos" ? workosSection(config) : undefined,
		hasAddon(config, "local-services")
			? localServicesSection(config)
			: undefined,
		firstCommandsSection(config),
		otherCommandsSection(pm, packages.root.scripts ?? {}),
		hasAddon(config, "redis-cache")
			? "## Redis cache\n\nSet `REDIS_URL` in the root `.env` for local development and in the Hono server environment for production. Use `redis://127.0.0.1:6379` for local Redis or `rediss://` for TLS. Production requires the URL. In development you can leave it unset to skip caching.\n\nCall `cachedExample({ namespace, key, ttlSeconds }, load)` from `apps/server/src/cache-example.ts` in server code. The first call opens the connection. On a miss or an outage, `load` supplies a fresh string. The example adds no route."
			: undefined,
		hasAddon(config, "cloudflare-api")
			? cloudflareApiSection(project)
			: undefined,
		hasAddon(config, "docker-api") ? dockerApiSection(config) : undefined,
		hasAddon(config, "expo-eas") ? easSection(pm) : undefined,
		hasAddon(config, "fly-api") ? flyApiSection(config) : undefined,
		hasAddon(config, "railway-api") ? railwayApiSection(config) : undefined,
		hasAddon(config, "vercel-web") ? vercelSection(config, project) : undefined,
		hasAddon(config, "github-deploy") ? githubDeploySection(config) : undefined,
		forgeSection(),
		hasAddon(config, "github-updates") ? githubUpdatesSection(pm) : undefined,
	];

	return `${sections.filter((section) => section !== undefined).join("\n\n")}\n`;
}

function byRoot(left: PlannedProjectModule, right: PlannedProjectModule) {
	return left.root < right.root ? -1 : left.root > right.root ? 1 : 0;
}

function appsSection(
	config: ForgeConfig,
	frameworks: ReadonlyArray<FrameworkDefinition>,
	modules: ReadonlyArray<PlannedProjectModule>,
) {
	const apps = [...modules].sort(byRoot).flatMap((module) => {
		const { config: moduleConfig, key, root } = module;
		return moduleConfig.type === "app"
			? [{ framework: moduleConfig.framework, key, root }]
			: [];
	});

	if (apps.length === 0) return undefined;

	const urls = new Map(
		webAppPlacements(config).map((instance) => [
			instance.key,
			`http://localhost:${instance.port}`,
		]),
	);

	const apiOrigin = standaloneApiOrigin(config);
	if (apiOrigin !== undefined) urls.set(standaloneBackendKey, apiOrigin);

	const lines = apps.map((app) => {
		const framework = frameworks.find(
			(definition) => definition.id === app.framework,
		)?.name;

		const url = app.key === undefined ? undefined : urls.get(app.key);
		const runs = framework === undefined ? "" : ` runs ${framework}`;
		const at = url === undefined ? "" : ` at ${url}`;
		return `- \`${app.root}\`${runs}${at}.`;
	});

	return ["## Apps", lines.join("\n")].join("\n\n");
}

function packagesSection(
	modules: ReadonlyArray<PlannedProjectModule>,
	packageJsons: ReadonlyMap<string, PackageJson>,
) {
	const packages = modules.filter((module) => module.config.type === "package");
	if (packages.length === 0) return undefined;

	const lines = [...packages].sort(byRoot).map((module) => {
		const name = packageJsons.get(module.root)?.name;
		return name === undefined
			? `- \`${module.root}\`.`
			: `- \`${module.root}\` holds \`${name}\`.`;
	});

	return ["## Packages", lines.join("\n")].join("\n\n");
}

interface EmptyVariable {
	readonly name: string;
	readonly note?: string;
	readonly use?: string;
}

const variableName = /^[A-Za-z_][A-Za-z0-9_]*$/;

function useCommand(line: string) {
	if (!line.startsWith("#")) return undefined;

	const directive = line.slice(1).trimStart();
	if (!directive.startsWith("@use ")) return undefined;

	const command = directive.slice("@use ".length).trim();
	return command === "" ? undefined : command;
}

function emptyAssignment(line: string) {
	const equals = line.indexOf("=");
	if (equals === -1) return undefined;

	const name = line.slice(0, equals);
	if (!variableName.test(name)) return undefined;

	const value = line.slice(equals + 1);
	const rest = (
		value.startsWith('""') || value.startsWith("''") ? value.slice(2) : value
	).trim();

	if (rest === "") return { name };
	if (!rest.startsWith("#")) return undefined;

	const note = rest.slice(1).trim();
	return note === "" ? { name } : { name, note };
}

export function emptyVariables(
	envExample: string,
): ReadonlyArray<EmptyVariable> {
	const variables: EmptyVariable[] = [];

	let use: string | undefined;
	for (const raw of envExample.split("\n")) {
		const line = raw.trim();

		const command = useCommand(line);
		if (command !== undefined) {
			use = command;
			continue;
		}

		const variable = emptyAssignment(line);
		if (variable !== undefined)
			variables.push(use === undefined ? variable : { ...variable, use });

		use = undefined;
	}

	return variables;
}

function environmentSection(
	config: ForgeConfig,
	envExample: string | undefined,
) {
	if (envExample === undefined) return undefined;

	const intro =
		"`.env` holds this machine's values and stays out of git. `.env.example` is its committed template.";

	const variables = emptyVariables(envExample);
	if (variables.length === 0) return ["## Environment", intro].join("\n\n");

	const lines = variables.map((variable) => {
		const hints = [
			...(variable.use === undefined
				? []
				: [`\`${variable.use}\` makes a new one`]),
			...(variable.note === undefined ? [] : [variable.note]),
		];

		return hints.length === 0
			? `- \`${variable.name}\``
			: `- \`${variable.name}\` (${hints.join("; ")})`;
	});

	const setup =
		config.authentication === "workos"
			? "The template leaves these variables empty. Check their values in `.env`."
			: "The template leaves these variables empty. Forge already wrote the ones it could generate into `.env`, so set the rest your setup needs there:";

	return ["## Environment", `${intro} ${setup}`, lines.join("\n")].join("\n\n");
}

function workosSection(config: ForgeConfig) {
	const origin = webDevOrigin(config);
	return [
		"## Set up WorkOS AuthKit",
		"`forge add workos` leaves an existing root `.env` unchanged. Fill in any missing values there. Leave the WorkOS API key unset to use PKCE.",
		[
			"- Set `WORKOS_CLIENT_ID` to your application's client ID.",
			"- If `WORKOS_COOKIE_PASSWORD` is missing or empty, run `openssl rand -hex 32` and use the output as its value.",
			`- For local development, set \`NEXT_PUBLIC_WORKOS_REDIRECT_URI=${origin}/callback\`.`,
		].join("\n"),
		`In the WorkOS dashboard, open **Redirects**. Register \`${origin}/callback\` as a redirect URI and \`${origin}/\` as the default sign-out URI. Set the initiate login URI to \`${origin}/sign-in\`.`,
		"Open `/account` to sign in. For production, generate a separate cookie password and keep it on the server. Register the same paths on your HTTPS origin and set `NEXT_PUBLIC_WORKOS_REDIRECT_URI` to the full callback URL before building.",
	].join("\n\n");
}

function firstCommandsSection(config: ResolvedForgeConfig) {
	const lines = firstCommands(config).map(
		(entry, index) =>
			`${index + 1}. \`${entry.command}\` ${firstCommandPurpose(entry.kind, config)}`,
	);

	return [
		"## First commands",
		"Run these from the project root, in order:",
		lines.join("\n"),
	].join("\n\n");
}

function otherCommandsSection(
	pm: PackageManagerId,
	scripts: Readonly<Record<string, string>>,
) {
	const lines = otherScripts
		.filter(({ script }) => scripts[script] !== undefined)
		.map(({ script, purpose }) => `- \`${pmRun(pm, script)}\` ${purpose}`);

	if (scripts["check:production"] !== undefined) {
		const command =
			pm === "pnpm"
				? pmRun(pm, "check:production")
				: scripts["check:production"];

		const setup =
			pm === "pnpm"
				? " This workspace disables automatic pnpm version switching and dependency installation before scripts. Use the pinned pnpm version and run `pnpm install` when dependencies change."
				: "";

		lines.push(
			`- \`${command}\` checks required production settings in the process environment. It ignores local \`.env\` files and makes no network or database calls.${setup}`,
		);
	}

	if (lines.length === 0) return undefined;

	return ["## Other commands", lines.join("\n")].join("\n\n");
}

function localServicesSection(config: ForgeConfig) {
	const services = localServiceNames(config);
	return [
		"## Local services",
		"Set these values in the root `.env` before starting Docker Compose. Use these connections only for local development.",
		services.includes("postgres")
			? "Choose a local `POSTGRES_PASSWORD` before the first start. Set both `DATABASE_URL` and `DATABASE_DIRECT_URL` to `postgresql://user:<password>@127.0.0.1:5432/postgres?sslmode=disable`. Replace `<password>` with the URL-encoded password. To change the host port, set `POSTGRES_PORT` and update both URLs. Changing the password in `.env` alone won't change an existing database."
			: undefined,
		services.includes("redis")
			? "Set `REDIS_URL=redis://127.0.0.1:6379`. To change the host port, set `REDIS_PORT` and update `REDIS_URL`. Local Redis has no password."
			: undefined,
		"From the project root, run `docker compose up -d --wait`. Check for `healthy` in `docker compose ps`. If a port is busy, set the corresponding port variable to a free port and run the start command again.",
		"Run `docker compose stop` to stop the services and `docker compose start` to restart them. Run `docker compose down` before removing the addon or changing your service selection. If you already removed a service, check the project containers before using `docker compose down --remove-orphans`. Both commands keep named volumes. Only run `docker compose down --volumes` if you want to delete the local data.",
		"Before upgrading, back up your data. Review the image release notes and replace the tag and SHA256 digest together in `compose.yaml`. Follow the upstream migration instructions for major versions.",
		"If you edited `compose.yaml`, Forge will refuse to delete it. After running `docker compose down`, rename the file to `compose.backup.yaml` and run `forge remove local-services`.",
	]
		.filter(Boolean)
		.join("\n\n");
}

function cloudflareApiSection(project: PlannedProject) {
	const server = project.modules.find(
		({ key }) => key === standaloneBackendKey,
	);

	if (server === undefined) return;

	return [
		"## Cloudflare Workers",
		`Add routes to \`${server.root}/src/app.ts\`. Node and Cloudflare Workers share them. Keep Node imports and the server environment loader out of the shared app.`,
		`From \`${server.root}\`, run \`pnpm dev\` for Node or \`pnpm preview:worker\` for a local Worker. A GET request to \`/\` returns \`{"ok":true}\`.`,
		"Check the Worker name in `wrangler.jsonc`. Run `pnpm deploy:worker --dry-run` to check the bundle locally. To publish to your Cloudflare account, sign in with Wrangler and run `pnpm deploy:worker`.",
		"Store production secrets with `pnpm exec wrangler secret put NAME`. Use `.dev.vars` for local secrets. Move those files outside the project before removing the addon.",
	].join("\n\n");
}

function dockerApiSection(config: ForgeConfig) {
	const port = standaloneBackendDevPort;
	const auth = config.authentication === "better-auth";
	const variables = auth
		? [
				"APP_ORIGIN",
				"DATABASE_URL",
				"DATABASE_DIRECT_URL",
				"AUTH_SECRET",
				"AUTH_COOKIE_DOMAIN",
				"AUTH_TRUSTED_PROXIES",
				"AUTH_CLIENT_IP_HEADER",
				...authSocialProviders(config).flatMap(({ envStem }) => [
					`${envStem}_CLIENT_ID`,
					`${envStem}_CLIENT_SECRET`,
				]),
				...authPluginEnvEntries(config).map(({ name }) => name),
			]
		: [];

	if (hasAddon(config, "redis-cache")) variables.push(redisUrl.name);

	const flags = variables.map((name) => ` -e ${name}`).join("");
	return [
		"## Run the API in Docker",
		"Run `pnpm install` and commit `pnpm-lock.yaml`. With BuildKit enabled, build the API from the project root with `docker build -f Dockerfile.api -t forge-api-test .`. The build uses the frozen lockfile and excludes the web app and local environment files.",
		"Export `WEB_URL` with the web app's public origin. Pass secrets at runtime only.",
		...(auth
			? [
					"Set `APP_ORIGIN` to the API's public origin and `AUTH_SECRET` to a random secret of at least 32 characters. Export both along with `DATABASE_URL` and `DATABASE_DIRECT_URL` for PostgreSQL. Export credentials for each enabled sign-in provider and plugin listed in `.env.example`. Apply migrations separately.",
				]
			: []),
		`${hasAddon(config, "production-check") ? "Run" : "For a preflight check, run `forge add production-check`, then run"} \`pnpm check:production\` with the full deployment environment, including \`VITE_SERVER_URL\` for the web app.`,
		`Start the container with \`docker run --rm --name api -p ${port}:${port} -e WEB_URL${flags} forge-api-test\`. To change the port, set \`PORT\` in the container and adjust the port mapping.`,
		`Check \`GET /\` with \`curl http://localhost:${port}/\`. Expect HTTP 200 and \`{"ok":true}\`. Stop the API with \`docker stop -t 10 api\`.`,
	].join("\n\n");
}

function easSection(pm: PackageManagerId) {
	const cli = `eas-cli@${versions.easCli.version}`;
	const command = pmDlx(
		pm,
		pm === "yarn" || pm === "bun" ? `--package ${cli} eas` : cli,
	);

	return [
		"## EAS Build",
		`Run these commands from \`apps/mobile\`. Use \`${command}\` in place of \`eas\` to run the pinned CLI. In \`app.json\`, set \`expo.owner\` to your Expo account or organization. Set \`expo.ios.bundleIdentifier\` and \`expo.android.package\` to your registered app identifiers.`,
		"Run `eas login`. If the app is unlinked, run `eas init --id <project-id>` with your existing EAS project ID. Check `expo.extra.eas.projectId` in `app.json` before you build.",
		"In the Expo dashboard, set `EXPO_PUBLIC_SERVER_URL` to the HTTPS URL of your API in both the `preview` and `production` environments. Without it, the app falls back to the local development server. Anyone can read public values in the app bundle. Keep server secrets and signing files out of the repository.",
		"Run `eas build --profile preview --platform all` for internal testing on registered iOS devices and Android. Run `eas build --profile production --platform all` for store builds. Neither command submits the app to a store.",
	].join("\n\n");
}

function flyApiSection(config: ForgeConfig) {
	const auth = config.authentication === "better-auth";
	return [
		"## Deploy the API to Fly.io",
		'Commit `pnpm-lock.yaml` and `fly.toml` at the repository root. Sign in with `flyctl auth login`. Set `FLY_APP` to your app name. For a new app, choose a globally unique name and run `flyctl apps create "$FLY_APP"`.',
		"Prepare a private file outside the repository with one `NAME=value` per line. Set `WEB_URL` to the public web origin. Keep secrets out of the build and `fly.toml`. Leave `PORT` in `fly.toml` equal to `internal_port`.",
		auth
			? 'Use the same site for the web app and API so browsers send cookies. For example, for `https://web.example.com`, run `flyctl certs add api.example.com --app "$FLY_APP"` and follow the DNS instructions. Set `APP_ORIGIN` to `https://api.example.com`. Replace both domains with yours.'
			: undefined,
		auth
			? "Include a random `AUTH_SECRET` of at least 32 characters, `DATABASE_URL`, `DATABASE_DIRECT_URL` and credentials for enabled sign-in providers and plugins. Apply migrations to your PostgreSQL database separately."
			: undefined,
		auth
			? "For per-client rate limits, set `AUTH_CLIENT_IP_HEADER=fly-client-ip` only if all clients connect directly through Fly Proxy. Leave it unset if traffic can bypass Fly Proxy or another proxy sits in front."
			: undefined,
		hasAddon(config, "redis-cache")
			? "Include `REDIS_URL` for your Redis instance."
			: undefined,
		'Run `flyctl secrets import --stage --app "$FLY_APP" < /path/to/secrets`. From the repository root, run `flyctl deploy --app "$FLY_APP"` to build `Dockerfile.api` and deploy the API.',
		auth
			? 'Set `VITE_SERVER_URL` to the same origin as `APP_ORIGIN` when you build the web app. Run `flyctl checks list --app "$FLY_APP"` and `curl -fsS "https://api.example.com/"` with your API domain.'
			: 'Set `VITE_SERVER_URL` to `https://$FLY_APP.fly.dev` when you build the web app. Run `flyctl checks list --app "$FLY_APP"` and `curl -fsS "https://$FLY_APP.fly.dev/"`.',
		'Expect HTTP 200 and `{"ok":true}`.',
		'To roll back, run `flyctl releases --image --app "$FLY_APP"`. Restore the last working `fly.toml`. If secrets changed, stage the previous values with the import command above. For each key added since that release, run `flyctl secrets unset --stage --app "$FLY_APP" NAME` with its name.',
		'Set `IMAGE` to the last working image reference, then run `flyctl deploy --app "$FLY_APP" --image "$IMAGE"`. Repeat the health check.',
	]
		.filter(Boolean)
		.join("\n\n");
}

function railwayApiSection(config: ForgeConfig) {
	return [
		"## Deploy the API to Railway",
		"Connect one Railway service to this repository. Leave Root Directory at the repository root. Commit `pnpm-lock.yaml` and `railway.json`. Railway builds `Dockerfile.api` from the root and runs the image command.",
		"If you customized `Dockerfile.api`, remove any cache mounts or give them [Railway service IDs](https://docs.railway.com/builds/dockerfiles#cache-mounts).",
		"Under **Settings** > **Networking**, generate a public domain or attach your own. Use its HTTPS origin for `VITE_SERVER_URL` when you build the web app.",
		"Set `WEB_URL` to the public web origin in the service variables. Railway injects `PORT` at runtime. Leave it unset and keep secrets out of the build and repository.",
		config.authentication === "better-auth"
			? "Set `APP_ORIGIN` to the public API origin. Add `AUTH_SECRET`, `DATABASE_URL`, `DATABASE_DIRECT_URL` and the credentials for your enabled sign-in providers and plugins as service variables. Use an existing PostgreSQL database and apply migrations separately."
			: undefined,
		config.authentication === "better-auth"
			? "If only the Railway edge can reach the API, set `AUTH_CLIENT_IP_HEADER` to `x-real-ip` for client rate limits. Leave it unset if callers can bypass the edge."
			: undefined,
		hasAddon(config, "redis-cache")
			? "Set `REDIS_URL` to your Redis connection URL in the service variables."
			: undefined,
		'To deploy the default branch manually, open the Railway command palette and choose **Deploy Latest Commit**. Check that `GET /` returns HTTP 200 and `{"ok":true}`. To roll back, open **Deployments** and choose **Rollback** on a previous successful deployment. Railway restores its image and service variables.',
	]
		.filter(Boolean)
		.join("\n\n");
}

function forgeSection() {
	return [
		"## Keeping it current",
		"Forge manages this project. Run `forge update` to bring the files it generated up to date, and commit the `.forge` directory and every `forge.json` file, since they record what Forge generated.",
		"Forge rewrites this README as the project changes until you edit it. After that, it leaves the file to you.",
	].join("\n\n");
}

function githubDeploySection(config: ForgeConfig) {
	const { target } = deploymentTarget(config);
	if (!target) return;

	const { token, variables, configure, verify } = target;
	const names = listAnd.format(variables.map((key) => `\`${key}\``));

	return [
		"## Deploy from GitHub Actions",
		"Commit the lockfile and `.github/workflows/deploy.yml` on the default branch. Disable automatic deployments from Git at the provider to avoid duplicate releases.",
		"Before the first run, open **Settings > Environments** in GitHub. Create `production`, add **Required reviewers** and prevent self-review. Allow deployments only from the default branch. If you can't enforce these rules, leave the workflow disabled.",
		configure,
		`In \`production\`, add \`${token}\` as an environment secret.${names ? ` Set ${names} under **Environment variables**.` : ""} Keep credentials out of repository and organization secrets.`,
		"Open **Actions > Deploy > Run workflow** and select the default branch. After the frozen install and root checks pass, have a reviewer verify the commit and approve the deployment. Check the provider dashboard for details if the command fails.",
		verify,
	].join("\n\n");
}

function githubUpdatesSection(pm: PackageManagerId) {
	const update = pmDlx(pm, "@ryuugg/forge@latest update");
	return [
		"## Weekly Forge updates",
		"Commit your package manager's lockfile. Every Monday, **Forge update** checks the default branch. If updates are available, it opens a pull request after a frozen install succeeds.",
		"Enable GitHub Actions and Issues. In **Settings > Actions > General**, select **Allow GitHub Actions to create and approve pull requests**. Allow the workflow to push to `forge/updates` and write to pull requests and issues.",
		"Pull requests that Forge opens or updates with `GITHUB_TOKEN` may need a manual CI run. If checks don't start, close and reopen the pull request.",
		`If Forge opens an issue, run \`${update} --check\` locally. Resolve conflicts and run \`${update}\` to apply the changes. Workflow files always need a local update. If dependencies changed, run \`${pm} install\` to refresh the lockfile. Review and commit your changes. Once they reach the default branch, rerun **Forge update** there to close the issue.`,
	].join("\n\n");
}

function vercelFeatureSettings(config: ResolvedForgeConfig) {
	if (config.authentication !== "better-auth") return;

	const features = authSocialProviders(config).map(
		({ id, envStem }) =>
			`- For ${authMethods.label(id)} sign-in, set \`${envStem}_CLIENT_ID\` and \`${envStem}_CLIENT_SECRET\`.`,
	);

	if (resolveAuthPlugins(config).includes("polar"))
		features.push(
			"- For Polar checkout and customer requests, set `POLAR_ACCESS_TOKEN`. For webhooks, set `POLAR_WEBHOOK_SECRET`. Set `POLAR_SERVER` to `production` for live payments. It defaults to `sandbox`.",
		);

	if (features.length > 0)
		return ["**Optional features**", "", ...features].join("\n");
}

function vercelSection(config: ResolvedForgeConfig, project: PlannedProject) {
	const app = project.modules.find(
		({ key }) => key === primaryWebAppName(config),
	);

	if (app === undefined) return;

	const root = app.root;
	const keys = Object.values(productionFields(config, project))
		.flat()
		.map(({ name }) => `\`${name}\``);

	const settings =
		config.authentication === undefined
			? "The app requires no environment variables."
			: `Set ${listAnd.format(keys)} in **Environment Variables** for each deployment environment. Set \`APP_ORIGIN\` to the app's public URL and use a fresh \`AUTH_SECRET\` of at least 32 characters. Keep secrets on the server. Apply database migrations separately.`;

	return [
		"## Vercel",
		`Commit the workspace lockfile (\`pnpm-lock.yaml\`). Set **Root Directory** to \`${root}\` and enable **Include files outside the root directory in the Build Step** so Vercel can read the workspace packages and lockfile.`,
		`Use the pnpm version pinned in the root \`package.json\`. In Vercel, select a compatible Node.js version and set \`ENABLE_EXPERIMENTAL_COREPACK=1\` in **Environment Variables**. From \`${root}\`, \`vercel.json\` runs \`${vercelConfig.installCommand}\` for the workspace and \`${vercelConfig.buildCommand}\` for this app.`,
		settings,
		hasAddon(config, "production-check")
			? "Run `pnpm check:production` at the workspace root with the same environment to check required settings offline."
			: undefined,
		vercelFeatureSettings(config),
	]
		.filter((line) => line !== undefined)
		.join("\n\n");
}
