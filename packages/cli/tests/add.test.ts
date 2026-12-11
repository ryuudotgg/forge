import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type AdapterDefinition,
	type AddonDefinition,
	defineAdapter,
	defineAddon,
	Subprocess,
} from "@ryuugg/core";
import * as generators from "@ryuugg/generators";
import {
	type ForgeConfig,
	type LoadedDefinitionRegistry,
	listVisibleAddons,
	loadDefinitionRegistry,
	type ResolvedForgeConfig,
	reservedWebAppNames,
} from "@ryuugg/generators";
import { Effect } from "effect";
import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { runAdd } from "../src/commands/add";
import { endRun } from "../src/run";
import { inDirectory } from "./discovery-fixtures";
import {
	failingAddonRegistry,
	planningFailures,
	withTempDir,
	writeText,
} from "./lifecycle-fixtures";
import {
	editManifest,
	forgeState,
	generatedProjects,
	moduleIdAt,
	readManifest,
	rewriteManagedFile,
	targetsOf,
} from "./project-fixtures";

function registryWith(options: {
	readonly adapters?: ReadonlyArray<AdapterDefinition<ResolvedForgeConfig>>;
	readonly addons: ReadonlyArray<AddonDefinition<ResolvedForgeConfig>>;
}): LoadedDefinitionRegistry {
	const base = loadDefinitionRegistry();
	return {
		catalog: [
			...base.catalog,
			...options.addons.map(
				(addon): LoadedDefinitionRegistry["catalog"][number] => ({
					available: true,
					category: addon.category,
					description: `${addon.name} fixture.`,
					experimental: false,
					hidden: false,
					id: addon.id,
					keywords: [addon.name.toLowerCase()],
					kind: "addon",
					name: addon.name,
					source: "first-party",
					summary: `Add ${addon.name}.`,
					targetMode: addon.targetMode,
				}),
			),
		],
		registry: {
			...base.registry,
			adapters: [...base.registry.adapters, ...(options.adapters ?? [])],
			addons: [...base.registry.addons, ...options.addons],
		},
	};
}

const promptMocks = vi.hoisted(() => ({
	cancel: vi.fn(),
	intro: vi.fn(),
	isCancel: vi.fn((_value: unknown) => false),
	logError: vi.fn(),
	logInfo: vi.fn(),
	logSuccess: vi.fn(),
	logWarn: vi.fn(),
	multiselect: vi.fn(),
	select: vi.fn(),
	text: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
	cancel: promptMocks.cancel,
	intro: promptMocks.intro,
	isCancel: promptMocks.isCancel,
	log: {
		error: promptMocks.logError,
		info: promptMocks.logInfo,
		success: promptMocks.logSuccess,
		warn: promptMocks.logWarn,
	},
	multiselect: promptMocks.multiselect,
	select: promptMocks.select,
	spinner: () => ({ start: vi.fn(), stop: vi.fn() }),
	text: promptMocks.text,
}));

vi.mock("@ryuugg/generators", async (importOriginal) => {
	const original = await importOriginal<typeof import("@ryuugg/generators")>();
	const { multiTargetAddon, singleTargetAddon } = await import(
		"./lifecycle-fixtures"
	);

	return {
		...original,
		loadDefinitionRegistry: () => {
			const loaded = original.loadDefinitionRegistry();
			return {
				...loaded,
				registry: {
					...loaded.registry,
					addons: [
						...loaded.registry.addons,
						singleTargetAddon,
						multiTargetAddon,
					],
				},
			};
		},
	};
});

const projects = generatedProjects("add");
afterAll(projects.cleanup);

const nextjs = {
	slug: "acme",
	packageManager: "pnpm",
	web: "nextjs",
} satisfies ForgeConfig;

const twoApps = {
	...nextjs,
	webApps: [{ name: "admin", framework: "nextjs" }],
} satisfies ForgeConfig;

const reactRouter = {
	slug: "acme",
	packageManager: "pnpm",
	backend: "self",
	web: "react-router",
} satisfies ForgeConfig;

const drizzle = {
	...nextjs,
	orm: "drizzle",
	database: "postgresql",
} satisfies ForgeConfig;

async function onTerminal<A>(run: () => Promise<A>): Promise<A> {
	const stdin = process.stdin.isTTY;
	const stdout = process.stdout.isTTY;
	const ci = process.env.CI;

	process.stdin.isTTY = true;
	process.stdout.isTTY = true;
	delete process.env.CI;

	try {
		return await run();
	} finally {
		process.stdin.isTTY = stdin;
		process.stdout.isTTY = stdout;
		if (ci !== undefined) process.env.CI = ci;
	}
}

async function refusesUnchanged(
	projectRoot: string,
	run: () => Promise<unknown>,
	message: string,
) {
	const before = await forgeState(projectRoot);
	await expect(run()).rejects.toThrow("exit:1");
	expect(promptMocks.logError).toHaveBeenCalledWith(message);
	expect(await forgeState(projectRoot)).toEqual(before);
}

function commitAll(projectRoot: string) {
	const git = (args: ReadonlyArray<string>) =>
		execFileSync("git", args, {
			cwd: projectRoot,
			env: Object.fromEntries(
				Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
			),
			stdio: "ignore",
		});

	git(["init", "--quiet"]);
	git(["add", "--all"]);
	git([
		"-c",
		"user.name=Forge",
		"-c",
		"user.email=forge@example.com",
		"-c",
		"commit.gpgsign=false",
		"-c",
		"core.hooksPath=/dev/null",
		"commit",
		"--quiet",
		"--message",
		"fixture",
	]);
}

describe("add command", () => {
	beforeEach(() => {
		endRun();
		vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		for (const mock of Object.values(promptMocks)) mock.mockReset();
		promptMocks.isCancel.mockReturnValue(false);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it.each([
		["@tanstack/react-query", { yes: true }],
		["@acme/forge-registry@1.2.3", {}],
	])(
		"refuses the third party id %s before loading the project",
		async (id, values) => {
			await withTempDir("add-third-party", (directory) =>
				inDirectory(directory, async () => {
					await expect(runAdd(id, values)).rejects.toThrow("exit:1");
				}),
			);

			expect(promptMocks.logError).toHaveBeenCalledExactlyOnceWith(
				"We don't support third party registries yet.",
			);

			expect(process.exit).toHaveBeenCalledExactlyOnceWith(1);
		},
	);

	it("adds a secondary named web beside a named primary", async () => {
		await projects.inProject({ ...nextjs, webName: "vault" }, async (root) => {
			await runAdd("nextjs", { name: "web", yes: true, "no-install": true });

			const { config } = await readManifest(root);
			expect(config.webApps).toEqual([
				{ name: "web", framework: "nextjs", port: 3002 },
			]);

			await expect(moduleIdAt(root, "apps/web")).resolves.toEqual(
				expect.any(String),
			);

			await expect(moduleIdAt(root, "apps/vault")).resolves.toEqual(
				expect.any(String),
			);
		});
	});

	it("refuses an addition that takes the custom primary's name", async () => {
		await projects.inProject({ ...nextjs, webName: "vault" }, (root) =>
			refusesUnchanged(
				root,
				() => runAdd("nextjs", { name: "vault", yes: true }),
				"vault names both the primary web app and a secondary one.",
			),
		);
	});

	it.each([false, true])(
		"prompts for an app name and handles cancellation %s",
		async (cancelled) => {
			await projects.inProject(nextjs, async (root) => {
				promptMocks.text.mockResolvedValue(
					cancelled ? Symbol("cancel") : "site",
				);

				promptMocks.isCancel.mockReturnValue(cancelled);

				if (cancelled) {
					const before = await forgeState(root);
					await expect(onTerminal(() => runAdd("nextjs", {}))).rejects.toThrow(
						"exit:1",
					);

					expect(await forgeState(root)).toEqual(before);
				} else {
					await onTerminal(() => runAdd("nextjs", {}));

					const { config } = await readManifest(root);
					expect(config.webApps).toEqual([
						{ name: "site", framework: "nextjs", port: 3002 },
					]);
				}
			});

			expect(promptMocks.text).toHaveBeenCalledWith(
				expect.objectContaining({
					message: "What is the name of this web app?",
					validate: expect.any(Function),
				}),
			);

			const validate = promptMocks.text.mock.calls[0]?.[0].validate;
			expect(validate?.("biome")).toBe(
				"biome is an addon id. Pick another name for this web app.",
			);

			expect(validate?.("email")).toBe(
				"email is reserved. Pick another name for this web app.",
			);

			expect(validate?.("Bad_Name")).toBe(
				"Bad_Name isn't a valid web app name. Start with a lowercase letter and use only lowercase letters, numbers and hyphens.",
			);
		},
	);

	it("requires an app name outside an interactive session", async () => {
		const stdin = process.stdin.isTTY;
		process.stdin.isTTY = false;

		try {
			await projects.inProject(nextjs, (root) =>
				refusesUnchanged(
					root,
					() => runAdd("nextjs", {}),
					"Pass --name to name the web app you want to add.",
				),
			);

			expect(promptMocks.text).not.toHaveBeenCalled();
		} finally {
			process.stdin.isTTY = stdin;
		}
	});

	it.each(["nextjs", "react-router", "tanstack-router", "tanstack-start"])(
		"adds a named %s client app without changing existing installs",
		async (framework) => {
			await projects.inProject(nextjs, async (root) => {
				const before = await readManifest(root);

				await runAdd(framework, {
					name: "site",
					yes: true,
					"no-install": true,
					client: true,
				});

				const after = await readManifest(root);
				expect(after.config.webApps).toEqual([
					{ name: "site", framework, client: true, port: 3002 },
				]);

				expect(after.installs).toEqual(before.installs);
				await expect(moduleIdAt(root, "apps/site")).resolves.toEqual(
					expect.any(String),
				);
			});

			expect(promptMocks.logSuccess).toHaveBeenCalledExactlyOnceWith(
				expect.stringMatching(/^We added the site web app\./),
			);

			expect(promptMocks.logInfo.mock.calls).toEqual([
				[
					'Add http://localhost:3002 to WEB_URLS in .env so site can call the API. With only local apps, that makes WEB_URLS="http://localhost:3002".',
				],
			]);
		},
	);

	it.each([
		{
			client: true,
			info: [
				[
					'Add http://localhost:3004 to WEB_URLS in .env so portal can call the API. With only local apps, that makes WEB_URLS="http://localhost:3002,http://localhost:3004".',
				],
			],
		},
		{ client: false, info: [] },
	])(
		"stamps existing ports and names every client when adding a client $client app",
		async ({ client, info }) => {
			const config = {
				...nextjs,
				webApps: [
					{ name: "admin", framework: "nextjs", client: true },
					{ name: "docs", framework: "nextjs" },
				],
			} satisfies ForgeConfig;

			await projects.inProject(config, async (root) => {
				await editManifest(root, (manifest) => ({
					...manifest,
					config: { ...manifest.config, webApps: config.webApps },
				}));

				await runAdd("tanstack-router", {
					name: "portal",
					yes: true,
					...(client ? { client: true } : {}),
				});

				expect((await readManifest(root)).config.webApps).toEqual([
					{ name: "admin", framework: "nextjs", client: true, port: 3002 },
					{ name: "docs", framework: "nextjs", port: 3003 },
					{
						name: "portal",
						framework: "tanstack-router",
						...(client ? { client: true } : {}),
						port: 3004,
					},
				]);
			});

			expect(promptMocks.logSuccess).toHaveBeenCalledExactlyOnceWith(
				expect.stringMatching(/^We added the portal web app\./),
			);

			expect(promptMocks.logInfo.mock.calls).toEqual(info);
		},
	);

	it("prints nothing more when a pending rename stops the add", async () => {
		await projects.inProject(twoApps, async (root) => {
			await editManifest(root, (manifest) => ({
				...manifest,
				config: {
					...manifest.config,
					webApps: [{ name: "dashboard", framework: "nextjs", port: 3002 }],
				},
			}));

			await refusesUnchanged(
				root,
				() => runAdd("nextjs", { name: "site", yes: true, client: true }),
				"We can't tell which apps to rename from apps/admin to apps/dashboard and apps/site. Rename one app at a time.",
			);
		});

		expect(promptMocks.logSuccess).not.toHaveBeenCalled();
		expect(promptMocks.logInfo).not.toHaveBeenCalled();
	});

	it.each(["web", "server", "auth", "../site", "Site", "site"])(
		"rejects reserved, invalid or duplicate app name %s",
		async (name) => {
			await projects.inProject(
				{ ...nextjs, webApps: [{ name: "site", framework: "nextjs" }] },
				async (root) => {
					const before = await forgeState(root);
					await expect(runAdd("nextjs", { name, yes: true })).rejects.toThrow(
						"exit:1",
					);

					expect(await forgeState(root)).toEqual(before);
				},
			);

			expect(promptMocks.logError).toHaveBeenCalledOnce();
		},
	);

	it("refuses every addon id in the definition registry as an app name", async () => {
		const firstParty = loadDefinitionRegistry();
		const projectAddon = defineAddon<ForgeConfig>({
			id: "sentry",
			name: "Sentry",
			version: "1.0.0",
			category: "tooling",
			exclusive: false,
			targetMode: "multiple",
			when: () => false,
			contribute: () => [],
		});

		const addonIds = [
			...firstParty.registry.addons.map((addon) => addon.id),
			projectAddon.id,
		];

		const namedLikeAddons = addonIds.filter(
			(id) =>
				/^[a-z][a-z0-9-]*$/.test(id) &&
				!reservedWebAppNames.some((name) => name === id),
		);

		expect(namedLikeAddons).toEqual(
			expect.arrayContaining(["biome", "tailwind", "sentry"]),
		);

		await projects.inProject(nextjs, async (root) => {
			vi.spyOn(generators, "loadDefinitionRegistry").mockReturnValue(
				registryWith({ addons: [projectAddon] }),
			);

			const before = await forgeState(root);

			for (const id of addonIds) {
				promptMocks.logError.mockReset();

				await expect(runAdd("nextjs", { name: id, yes: true })).rejects.toThrow(
					"exit:1",
				);

				if (namedLikeAddons.includes(id))
					expect(promptMocks.logError).toHaveBeenCalledWith(
						`${id} is an addon id. Pick another name for this web app.`,
					);
			}

			expect(await forgeState(root)).toEqual(before);
		});
	});

	it("requires an app name with --yes", async () => {
		await projects.inProject(nextjs, (root) =>
			refusesUnchanged(
				root,
				() => runAdd("nextjs", { yes: true }),
				"Pass --name to name the web app you want to add.",
			),
		);

		expect(promptMocks.text).not.toHaveBeenCalled();
	});

	it("refuses a secondary without a primary web app", async () => {
		await projects.inProject({ slug: "acme", packageManager: "pnpm" }, (root) =>
			refusesUnchanged(
				root,
				() => runAdd("nextjs", { name: "site" }),
				"You need a primary web app before adding another web app.",
			),
		);
	});

	it("refuses an unmanaged app directory", async () => {
		await projects.inProject(nextjs, async (root) => {
			await writeText(join(root, "apps/site/README.md"), "Unmanaged app");

			await refusesUnchanged(
				root,
				() => runAdd("nextjs", { name: "site" }),
				'We can\'t add "site" because apps/site already exists.',
			);
		});
	});

	it.each(planningFailures)(
		"prints planning failure: $message",
		async ({ failure, message }) => {
			await projects.inProject(nextjs, async (root) => {
				vi.spyOn(generators, "loadDefinitionRegistry").mockReturnValue(
					failingAddonRegistry(failure),
				);

				const before = await forgeState(root);
				await expect(runAdd("test-refusal", {})).rejects.toThrow("exit:1");
				expect(await forgeState(root)).toEqual(before);
			});

			expect(promptMocks.logError).toHaveBeenCalledExactlyOnceWith(message);
			expect(process.exit).toHaveBeenCalledWith(1);
		},
	);

	it("rejects adding email to an existing project", async () => {
		await projects.inProject(nextjs, (root) =>
			refusesUnchanged(
				root,
				() => runAdd("email", {}),
				"We can't add email to an existing project yet.",
			),
		);
	});

	it.each([
		{ label: "a Hono host", slots: undefined },
		{
			label: "a host that records only its tRPC slot",
			slots: { trpc: "src/routes/trpc.ts" },
		},
	])("adds oRPC to $label with TanStack Router", async ({ slots }) => {
		await projects.inProject(
			{
				slug: "acme",
				packageManager: "pnpm",
				backend: "hono",
				web: "tanstack-router",
			},
			async (root) => {
				if (slots !== undefined)
					await rewriteManagedFile(
						root,
						"apps/server/forge.json",
						(marker) => ({
							...marker,
							slots,
						}),
					);

				await runAdd("orpc", {});

				expect(promptMocks.logError).not.toHaveBeenCalled();
				expect((await readManifest(root)).config.rpc).toBe("orpc");
				expect(await targetsOf(root, "orpc")).toEqual([
					{ kind: "module", moduleId: await moduleIdAt(root, "apps/server") },
				]);
			},
		);
	});

	it("searches the curated addon catalog when called without an id", async () => {
		await projects.inProject(nextjs, async (root) => {
			promptMocks.text.mockResolvedValue("tailwind");

			await onTerminal(() => runAdd(undefined, {}));

			expect((await readManifest(root)).config.style).toBe("tailwind");
			expect(await targetsOf(root, "tailwind")).toEqual([{ kind: "project" }]);
		});

		expect(promptMocks.text).toHaveBeenCalledWith({
			message: "Search for an addon (leave blank to browse).",
			placeholder: "tailwind, auth, trpc...",
		});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});

	it("takes an interrupted add as its own run to finish", async () => {
		await projects.inProject(nextjs, async (root) => {
			const [manifest, lockfile] = await forgeState(root);
			await writeFile(
				join(root, ".forge/state.json"),
				`{"command":["add","tailwind"],"lockfile":${lockfile},"manifest":${manifest}}`,
			);

			await expect(runAdd("tailwind", {})).rejects.toThrow("exit:1");
		});

		expect(promptMocks.logError).toHaveBeenCalledExactlyOnceWith(
			"An earlier Forge command stopped before it finished and left no record Forge can finish. Restore this project from version control, then delete .forge/state.json.",
		);
	});

	it("offers every visible addon when the search is left blank", async () => {
		await projects.inProject(nextjs, async (root) => {
			promptMocks.text.mockResolvedValue("");
			promptMocks.select.mockResolvedValue("tailwind");

			await onTerminal(() => runAdd(undefined, {}));

			expect(await targetsOf(root, "tailwind")).toEqual([{ kind: "project" }]);
		});

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Which addon do you want to add?",
			options: listVisibleAddons().map((entry) => ({
				hint: entry.summary,
				label: entry.name,
				value: entry.id,
			})),
		});
	});

	it.each([
		{ label: "hidden", query: "root" },
		{ label: "announced", query: "authjs" },
	])("keeps $label addons out of the search results", async ({ query }) => {
		await projects.inProject(nextjs, async (root) => {
			promptMocks.text.mockResolvedValue(query);

			await refusesUnchanged(
				root,
				() => onTerminal(() => runAdd(undefined, {})),
				"We couldn't find an addon matching that search.",
			);
		});

		expect(promptMocks.select).not.toHaveBeenCalled();
	});

	it("cancels the run when the addon search is dismissed", async () => {
		await projects.inProject(nextjs, async (root) => {
			const cancelSentinel = Symbol("cancelled");
			promptMocks.text.mockResolvedValue(cancelSentinel);
			promptMocks.isCancel.mockImplementation(
				(value: unknown) => value === cancelSentinel,
			);

			const before = await forgeState(root);
			await expect(onTerminal(() => runAdd(undefined, {}))).rejects.toThrow(
				"exit:1",
			);

			expect(await forgeState(root)).toEqual(before);
		});

		expect(promptMocks.cancel).toHaveBeenCalledWith(
			"You've extinguished the forge.",
		);
	});

	it("installs a project-level addon without prompting even when multiple modules exist", async () => {
		await projects.inProject(twoApps, async (root) => {
			await runAdd("tailwind", {});
			expect((await readManifest(root)).config.style).toBe("tailwind");
			expect(await targetsOf(root, "tailwind")).toEqual([{ kind: "project" }]);
		});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});

	it("sets the mapped config field when adding an orm", async () => {
		await projects.inProject(nextjs, async (root) => {
			await runAdd("prisma", {});
			expect((await readManifest(root)).config.orm).toBe("prisma");
			expect(await targetsOf(root, "prisma")).toEqual([{ kind: "project" }]);
		});
	});

	it.each([true, false])(
		"switches Biome to Oxc with no-install %s",
		async (noInstall) => {
			await projects.inProject(
				{ ...drizzle, linter: "biome" },
				async (root) => {
					const packagePath = join(root, "package.json");
					await writeFile(
						packagePath,
						(await readFile(packagePath, "utf-8")).replace(
							/"check": "[^"]+"/,
							'"check": "our own check"',
						),
					);

					commitAll(root);

					const before = await readManifest(root);
					const run = Subprocess.run;
					const packageManager = vi
						.spyOn(Subprocess, "run")
						.mockImplementation((options) =>
							options.command === "git"
								? run(options)
								: Effect.succeed({ exitCode: 0, output: "" }),
						);

					await runAdd("oxc", {
						"no-install": noInstall,
						"accept-forge": true,
					});

					const after = await readManifest(root);
					expect(after.config.linter).toBe("oxc");
					expect(await readFile(packagePath, "utf-8")).toContain(
						'"check": "oxlint && oxfmt --check"',
					);

					expect(after.installs.map((install) => install.definitionId)).toEqual(
						[
							...before.installs.flatMap((install) =>
								install.definitionId === "biome" ? [] : [install.definitionId],
							),
							"oxc",
						],
					);

					const commands = packageManager.mock.calls.flatMap(([options]) =>
						options.command === "git"
							? []
							: [[options.command, ...options.args].join(" ")],
					);

					expect(commands[0]).toBe(
						noInstall ? undefined : "pnpm install --no-frozen-lockfile",
					);
				},
			);

			expect(promptMocks.logError).not.toHaveBeenCalled();
		},
	);

	it("rejects adding a second orm instead of swapping", async () => {
		await projects.inProject(drizzle, (root) =>
			refusesUnchanged(
				root,
				() => runAdd("prisma", {}),
				"This project already uses Drizzle.",
			),
		);
	});

	it.each([
		{ id: "yarn", message: "We can't switch package managers yet." },
		{
			id: "better-auth",
			message: "You need to add an ORM before you can use Better Auth.",
		},
		{
			id: "ui",
			message:
				"You need a web app with Tailwind CSS before you can use the UI package.",
		},
		{
			id: "hono",
			message: "We can't add a backend framework to an existing project yet.",
		},
		{
			id: "expo",
			message: "We can't add a mobile framework to an existing project yet.",
		},
		{ id: "missing", message: 'We couldn\'t find the "missing" addon.' },
		{ id: "authjs", message: '"Auth.js" isn\'t available yet.' },
	])(
		"refuses to add $id to a plain Next.js project",
		async ({ id, message }) => {
			await projects.inProject(nextjs, (root) =>
				refusesUnchanged(root, () => runAdd(id, {}), message),
			);
		},
	);

	it("adds better-auth once an orm is installed", async () => {
		await projects.inProject(drizzle, async (root) => {
			await runAdd("better-auth", {});

			expect((await readManifest(root)).config.authentication).toBe(
				"better-auth",
			);

			expect(await targetsOf(root, "better-auth")).toEqual([
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/web") },
			]);

			expect(await targetsOf(root, "drizzle")).toEqual([{ kind: "project" }]);
		});
	});

	it("records opt-in addons on the config so contributions stay in sync", async () => {
		await projects.inProject(
			{ ...nextjs, addons: ["lefthook"] },
			async (root) => {
				await runAdd("commitlint", {});

				expect((await readManifest(root)).config.addons).toEqual([
					"lefthook",
					"commitlint",
				]);

				expect(await targetsOf(root, "commitlint")).toEqual([
					{ kind: "project" },
				]);
			},
		);
	});

	it("installs a compatible addon into the only matching module without prompting", async () => {
		await projects.inProject(nextjs, async (root) => {
			await runAdd("mock-single", {});

			expect(await targetsOf(root, "mock-single")).toEqual([
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/web") },
			]);
		});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});

	it("uses the first compatible module for a single-target addon", async () => {
		await projects.inProject(twoApps, async (root) => {
			await runAdd("mock-single", {});

			expect(await targetsOf(root, "mock-single")).toEqual([
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/admin") },
			]);
		});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});

	it("skips package modules when adding an adapter addon", async () => {
		await projects.inProject({ ...nextjs, style: "tailwind" }, async (root) => {
			await runAdd("trpc", {});

			expect((await readManifest(root)).config.rpc).toBe("trpc");
			expect(await targetsOf(root, "trpc")).toEqual([
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/web") },
			]);
		});
	});

	it("replaces the install record with the first compatible module", async () => {
		await projects.inProject(twoApps, async (root) => {
			const web = await moduleIdAt(root, "apps/web");
			await editManifest(root, (manifest) => ({
				...manifest,
				installs: [
					...manifest.installs,
					{
						definitionId: "mock-single",
						targets: [{ kind: "module", moduleId: web }],
					},
				],
			}));

			await runAdd("mock-single", {});

			expect(await targetsOf(root, "mock-single")).toEqual([
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/admin") },
			]);
		});
	});

	it("records every compatible module for a multiple-target addon", async () => {
		await projects.inProject(twoApps, async (root) => {
			await runAdd("mock-multi", {});

			expect(await targetsOf(root, "mock-multi")).toEqual([
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/admin") },
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/web") },
			]);
		});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});

	it("merges new module targets into an existing multi-target install without duplicates", async () => {
		await projects.inProject(twoApps, async (root) => {
			const web = await moduleIdAt(root, "apps/web");
			await editManifest(root, (manifest) => ({
				...manifest,
				installs: [
					...manifest.installs,
					{
						definitionId: "mock-multi",
						targets: [{ kind: "module", moduleId: web }],
					},
				],
			}));

			await runAdd("mock-multi", {});

			expect(await targetsOf(root, "mock-multi")).toEqual([
				{ kind: "module", moduleId: web },
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/admin") },
			]);
		});
	});

	it("leaves the project untouched when re-adding an installed addon", async () => {
		await projects.inProject({ ...nextjs, style: "tailwind" }, async (root) => {
			const before = await forgeState(root);
			await runAdd("tailwind", {});
			expect(await forgeState(root)).toEqual(before);
		});

		expect(promptMocks.logInfo).toHaveBeenCalledWith(
			"Tailwind CSS is already installed.",
		);
	});

	it("shows a friendly error when no module is compatible", async () => {
		await projects.inProject(reactRouter, (root) =>
			refusesUnchanged(
				root,
				() => runAdd("mock-single", {}),
				'We couldn\'t find a compatible target for "Mock Single".',
			),
		);
	});

	it.each([
		{ framework: "react-router", name: "React Router" },
		{ framework: "future-web", name: "Future Web" },
	])(
		"names unsupported $framework for an adapter-backed addon",
		async ({ framework, name }) => {
			const addon = defineAddon<ForgeConfig>({
				id: "adapter-only",
				name: "Adapter Only",
				version: "1.0.0",
				category: "tooling",
				exclusive: false,
				targetMode: "single",
				when: () => false,
				contribute: () => [],
			});

			const adapter = defineAdapter<ForgeConfig>({
				addon: addon.id,
				framework: "nextjs",
				contribute: () => [],
			});

			await projects.inProject(reactRouter, async (root) => {
				if (framework !== "react-router")
					await rewriteManagedFile(root, "apps/web/forge.json", (marker) => ({
						...marker,
						framework,
					}));

				vi.spyOn(generators, "loadDefinitionRegistry").mockReturnValue(
					registryWith({ addons: [addon], adapters: [adapter] }),
				);

				await refusesUnchanged(
					root,
					() => runAdd(addon.id, {}),
					`Adapter Only does not support ${name} yet.`,
				);
			});

			expect(promptMocks.logError).toHaveBeenCalledOnce();
		},
	);

	it("refuses an adapter-backed addon when no modules are compatible", async () => {
		const addon = defineAddon<ForgeConfig>({
			id: "no-targets",
			name: "No Targets",
			version: "1.0.0",
			category: "tooling",
			exclusive: false,
			targetMode: "single",
			when: () => false,
			contribute: () => [],
		});

		await projects.inProject(
			{
				slug: "acme",
				packageManager: "pnpm",
				orm: "drizzle",
				database: "postgresql",
			},
			async (root) => {
				vi.spyOn(generators, "loadDefinitionRegistry").mockReturnValue(
					registryWith({
						addons: [addon],
						adapters: [
							defineAdapter<ForgeConfig>({
								addon: addon.id,
								framework: "nextjs",
								contribute: () => [],
							}),
						],
					}),
				);

				await refusesUnchanged(
					root,
					() => runAdd(addon.id, {}),
					'We couldn\'t find a compatible target for "No Targets".',
				);
			},
		);

		expect(promptMocks.logError).toHaveBeenCalledOnce();
	});

	it("applies target predicates when adding directly", async () => {
		let adminId: string | undefined;
		const addon = defineAddon<ForgeConfig>({
			id: "admin-only",
			name: "Admin Only",
			version: "1.0.0",
			category: "tooling",
			compatibility: { app: { frameworks: ["nextjs"] } },
			exclusive: false,
			targetMode: "multiple",
			target: (_config, module) => module.id === adminId,
			when: () => false,
			contribute: () => [],
		});

		await projects.inProject(twoApps, async (root) => {
			adminId = await moduleIdAt(root, "apps/admin");
			vi.spyOn(generators, "loadDefinitionRegistry").mockReturnValue(
				registryWith({ addons: [addon] }),
			);

			await runAdd(addon.id, {});

			expect(await targetsOf(root, addon.id)).toEqual([
				{ kind: "module", moduleId: adminId },
			]);
		});
	});

	it("adds tRPC to a React Router module", async () => {
		await projects.inProject(reactRouter, async (root) => {
			await runAdd("trpc", {});

			expect(promptMocks.logError).not.toHaveBeenCalled();
			expect((await readManifest(root)).config.rpc).toBe("trpc");
			expect(await targetsOf(root, "trpc")).toEqual([
				{ kind: "module", moduleId: await moduleIdAt(root, "apps/web") },
			]);
		});
	});
});
