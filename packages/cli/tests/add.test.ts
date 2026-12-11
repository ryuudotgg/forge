import {
	type AdapterDefinition,
	type AddonDefinition,
	type DiscoveredModule,
	defineAdapter,
	defineAddon,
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
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runAdd } from "../src/commands/add";
import {
	adminModule,
	appModule,
	failingAddonRegistry,
	managedProject,
	packageModule,
	planningFailures,
	reactRouterModule,
	withTempDir,
	writeText,
} from "./lifecycle-fixtures";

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
	confirm: vi.fn(),
	intro: vi.fn(),
	isCancel: vi.fn((_value: unknown) => false),
	logError: vi.fn(),
	logInfo: vi.fn(),
	logSuccess: vi.fn(),
	logWarn: vi.fn(),
	multiselect: vi.fn(),
	select: vi.fn(),
	spinner: vi.fn(),
	spinnerStart: vi.fn(),
	spinnerStop: vi.fn(),
	text: vi.fn(),
}));

const lifecycleMocks = vi.hoisted(() => ({
	applyInstalledPlan: vi.fn(),
	configuredPackageManager: vi.fn(),
	loadManagedProject: vi.fn(),
}));

const switchMocks = vi.hoisted(() => ({ runSwitch: vi.fn() }));

vi.mock("../src/commands/switch", () => ({
	runSwitch: switchMocks.runSwitch,
}));

vi.mock("@clack/prompts", () => ({
	cancel: promptMocks.cancel,
	confirm: promptMocks.confirm,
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
	spinner: promptMocks.spinner,
	text: promptMocks.text,
}));

vi.mock("../src/commands/lifecycle", () => ({
	applyInstalledPlan: lifecycleMocks.applyInstalledPlan,
	configuredPackageManager: lifecycleMocks.configuredPackageManager,
	loadManagedProject: lifecycleMocks.loadManagedProject,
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
		if (ci === undefined) delete process.env.CI;
		else process.env.CI = ci;
	}
}

describe("add command", () => {
	it.each([
		["@tanstack/react-query", { yes: true }],
		["@acme/forge-registry@1.2.3", {}],
	])(
		"refuses the third party id %s before loading the project",
		async (id, values) => {
			const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
				throw new Error(`exit:${code ?? 0}`);
			});

			try {
				await expect(runAdd(id, values)).rejects.toThrow("exit:1");

				expect(promptMocks.logError).toHaveBeenCalledExactlyOnceWith(
					"We don't support third party registries yet.",
				);

				expect(exit).toHaveBeenCalledExactlyOnceWith(1);
				expect(lifecycleMocks.loadManagedProject).not.toHaveBeenCalled();
				expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
			} finally {
				exit.mockRestore();
			}
		},
	);

	it("adds a secondary named web beside a named primary", async () => {
		const project = managedProject({
			config: { slug: "acme", web: "nextjs", webName: "vault" },
			modules: [
				{ ...appModule, root: "apps/vault", packageName: "@acme/vault" },
			],
		});

		lifecycleMocks.loadManagedProject.mockResolvedValue(project);

		await runAdd("nextjs", { name: "web", yes: true, "no-install": true });

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			project.projectRoot,
			{
				...project.config,
				webApps: [{ name: "web", framework: "nextjs", port: 3002 }],
			},
			project.manifest.installs,
			undefined,
			{ command: ["add", "nextjs", "--name", "web"] },
			{
				additions: [{ framework: "nextjs", root: "apps/web" }],
				modules: project.modules,
				records: project.manifest.modules,
			},
		);
	});

	it("refuses an addition that takes the custom primary's name", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ config: { web: "nextjs", webName: "vault" } }),
		);

		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			await expect(
				runAdd("nextjs", { name: "vault", yes: true }),
			).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"vault names both the primary web app and a secondary one.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it.each([false, true])(
		"prompts for an app name and handles cancellation %s",
		async (cancelled) => {
			const stdin = process.stdin.isTTY;
			const stdout = process.stdout.isTTY;
			const ci = process.env.CI;
			const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
				throw new Error(`exit:${code ?? 0}`);
			});

			process.stdin.isTTY = true;
			process.stdout.isTTY = true;
			delete process.env.CI;

			const project = managedProject();
			lifecycleMocks.loadManagedProject.mockResolvedValue(project);
			promptMocks.text.mockResolvedValue(cancelled ? Symbol("cancel") : "site");
			promptMocks.isCancel.mockReturnValue(cancelled);

			try {
				if (cancelled) {
					await expect(runAdd("nextjs", {})).rejects.toThrow("exit:1");
					expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
				} else {
					await runAdd("nextjs", {});

					expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
						".",
						{
							slug: "acme",
							web: "nextjs",
							webApps: [{ name: "site", framework: "nextjs", port: 3002 }],
						},
						[],
						undefined,
						{ command: ["add", "nextjs", "--name", "site"] },
						{
							additions: [{ framework: "nextjs", root: "apps/site" }],
							modules: project.modules,
							records: project.manifest.modules,
						},
					);
				}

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
			} finally {
				exit.mockRestore();
				process.stdin.isTTY = stdin;
				process.stdout.isTTY = stdout;

				if (ci === undefined) delete process.env.CI;
				else process.env.CI = ci;

				promptMocks.isCancel.mockReturnValue(false);
			}
		},
	);

	it("requires an app name outside an interactive session", async () => {
		const stdin = process.stdin.isTTY;
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		process.stdin.isTTY = false;
		lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

		try {
			await expect(runAdd("nextjs", {})).rejects.toThrow("exit:1");
			expect(promptMocks.text).not.toHaveBeenCalled();
			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
			process.stdin.isTTY = stdin;
		}
	});

	it.each(["nextjs", "react-router", "tanstack-router", "tanstack-start"])(
		"adds a named %s app without changing existing installs",
		async (framework) => {
			const project = managedProject({
				installs: [
					{
						definitionId: "tailwind",
						targets: [{ kind: "module", moduleId: appModule.id }],
					},
				],
			});

			lifecycleMocks.loadManagedProject.mockResolvedValue(project);

			await runAdd(framework, {
				name: "site",
				yes: true,
				"no-install": true,
				client: true,
			});

			expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
				project.projectRoot,
				{
					...project.config,
					webApps: [{ name: "site", framework, client: true, port: 3002 }],
				},
				project.manifest.installs,
				undefined,
				{
					command: ["add", framework, "--name", "site", "--client"],
					followUp: expect.stringContaining("to WEB_URLS in .env so site"),
				},
				{
					additions: [{ framework, root: "apps/site" }],
					modules: project.modules,
					records: project.manifest.modules,
				},
			);

			expect(promptMocks.logSuccess.mock.calls).toEqual([
				["We added the site web app."],
			]);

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
			const project = managedProject({
				config: {
					slug: "acme",
					web: "nextjs",
					webApps: [
						{ name: "admin", framework: "nextjs", client: true },
						{ name: "docs", framework: "nextjs" },
					],
				},
			});

			lifecycleMocks.loadManagedProject.mockResolvedValue(project);

			await runAdd("tanstack-router", {
				name: "portal",
				yes: true,
				...(client ? { client: true } : {}),
			});

			expect(lifecycleMocks.applyInstalledPlan.mock.calls[0]?.[1]).toEqual({
				slug: "acme",
				web: "nextjs",
				webApps: [
					{ name: "admin", framework: "nextjs", client: true, port: 3002 },
					{ name: "docs", framework: "nextjs", port: 3003 },
					{
						name: "portal",
						framework: "tanstack-router",
						...(client ? { client: true } : {}),
						port: 3004,
					},
				],
			});

			expect(promptMocks.logSuccess.mock.calls).toEqual([
				["We added the portal web app."],
			]);

			expect(promptMocks.logInfo.mock.calls).toEqual(info);
		},
	);

	it("prints nothing when the add fails to apply", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
		lifecycleMocks.applyInstalledPlan.mockRejectedValue(new Error("exit:1"));

		await expect(
			runAdd("nextjs", { name: "site", yes: true, client: true }),
		).rejects.toThrow("exit:1");

		expect(promptMocks.logSuccess).not.toHaveBeenCalled();
		expect(promptMocks.logInfo).not.toHaveBeenCalled();
	});

	it.each(["web", "server", "auth", "../site", "Site", "site"])(
		"rejects reserved, invalid or duplicate app name %s",
		async (name) => {
			const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
				throw new Error(`exit:${code ?? 0}`);
			});

			try {
				lifecycleMocks.loadManagedProject.mockResolvedValue(
					managedProject({
						config: {
							web: "nextjs",
							webApps: [{ name: "site", framework: "nextjs" }],
						},
					}),
				);

				await expect(runAdd("nextjs", { name, yes: true })).rejects.toThrow(
					"exit:1",
				);

				expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
			} finally {
				exit.mockRestore();
			}
		},
	);

	it("refuses every addon id in the definition registry as an app name", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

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

		const loaded = registryWith({ addons: [projectAddon] });
		const registry = vi
			.spyOn(generators, "loadDefinitionRegistry")
			.mockReturnValue(loaded);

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

		try {
			for (const id of addonIds) {
				lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
				promptMocks.logError.mockReset();

				await expect(runAdd("nextjs", { name: id, yes: true })).rejects.toThrow(
					"exit:1",
				);

				if (namedLikeAddons.includes(id))
					expect(promptMocks.logError).toHaveBeenCalledWith(
						`${id} is an addon id. Pick another name for this web app.`,
					);
			}

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			registry.mockRestore();
			exit.mockRestore();
		}
	});

	it("requires an app name with --yes", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

			await expect(runAdd("nextjs", { yes: true })).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"Pass --name to name the web app you want to add.",
			);

			expect(promptMocks.text).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("refuses a secondary without a primary web app", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(
				managedProject({ config: {}, modules: [] }),
			);

			await expect(runAdd("nextjs", { name: "site" })).rejects.toThrow(
				"exit:1",
			);

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"You need a primary web app before adding another web app.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("refuses an unmanaged app directory", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			await withTempDir("add-web-app", async (projectRoot) => {
				await writeText(`${projectRoot}/apps/site/README.md`, "Unmanaged app");
				lifecycleMocks.loadManagedProject.mockResolvedValue({
					...managedProject(),
					projectRoot,
				});

				await expect(runAdd("nextjs", { name: "site" })).rejects.toThrow(
					"exit:1",
				);

				expect(promptMocks.logError).toHaveBeenCalledWith(
					'We can\'t add "site" because apps/site already exists.',
				);

				expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
			});
		} finally {
			exit.mockRestore();
		}
	});

	it.each(planningFailures)(
		"prints planning failure: $message",
		async ({ failure, message }) => {
			const loaded = failingAddonRegistry(failure);
			const registry = vi
				.spyOn(generators, "loadDefinitionRegistry")
				.mockReturnValue(loaded);

			const lifecycle = await vi.importActual<
				typeof import("../src/commands/lifecycle")
			>("../src/commands/lifecycle");

			const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
				throw new Error(`exit:${code ?? 0}`);
			});

			lifecycleMocks.loadManagedProject.mockResolvedValue(
				managedProject({ config: { slug: "acme" }, modules: [] }),
			);

			lifecycleMocks.applyInstalledPlan.mockImplementation(
				(...args: Parameters<typeof lifecycle.applyInstalledPlan>) =>
					lifecycle.applyInstalledPlan(
						args[0],
						args[1],
						args[2],
						{ node: "22.11.0", pnpm: "10.12.1" },
						args[4],
					),
			);

			try {
				await expect(runAdd("test-refusal", {})).rejects.toThrow("exit:1");
				expect(promptMocks.logError).toHaveBeenCalledExactlyOnceWith(message);
				expect(exit).toHaveBeenCalledWith(1);
			} finally {
				registry.mockRestore();
				exit.mockRestore();
			}
		},
	);

	beforeEach(() => {
		switchMocks.runSwitch.mockReset();

		lifecycleMocks.applyInstalledPlan.mockReset();
		lifecycleMocks.applyInstalledPlan.mockResolvedValue({
			dependenciesChanged: false,
			declined: [],
			dropped: [],
			mergedByLine: [],
			written: [],
			removed: [],
			moved: [],
			retained: [],
		});

		lifecycleMocks.configuredPackageManager.mockReset();

		lifecycleMocks.loadManagedProject.mockReset();

		promptMocks.cancel.mockReset();
		promptMocks.intro.mockReset();
		promptMocks.isCancel.mockReset();

		promptMocks.logError.mockReset();
		promptMocks.logInfo.mockReset();
		promptMocks.logSuccess.mockReset();
		promptMocks.logWarn.mockReset();

		promptMocks.multiselect.mockReset();
		promptMocks.select.mockReset();

		promptMocks.spinner.mockReset();
		promptMocks.spinnerStart.mockReset();
		promptMocks.spinnerStop.mockReset();

		promptMocks.text.mockReset();

		lifecycleMocks.configuredPackageManager.mockImplementation(
			(config: { readonly packageManager?: unknown }) =>
				["pnpm", "npm", "Yarn", "Bun"].includes(String(config.packageManager))
					? config.packageManager
					: "pnpm",
		);

		promptMocks.spinner.mockImplementation(() => ({
			start: promptMocks.spinnerStart,
			stop: promptMocks.spinnerStop,
		}));
	});

	it("rejects adding email to an existing project", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ config: { slug: "acme" } }),
		);

		try {
			await expect(runAdd("email", {})).rejects.toThrow("exit:1");
			expect(promptMocks.logError).toHaveBeenCalledWith(
				"We can't add email to an existing project yet.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("adds oRPC to a Hono host with TanStack Router", async () => {
		const host: DiscoveredModule = {
			framework: "hono",
			id: "hono-host",
			packageName: "@acme/server",
			root: "apps/server",
			slots: { api: "src/routes", orpc: "src/index.ts" },
			template: { id: "hono/base", version: 1 },
			type: "app",
		};

		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({
				config: { slug: "acme", backend: "hono", web: "tanstack-router" },
				modules: [host],
			}),
		);

		await runAdd("orpc", {});

		expect(promptMocks.logError).not.toHaveBeenCalled();
		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", backend: "hono", web: "tanstack-router", rpc: "orpc" },
			[
				{
					definitionId: "orpc",
					targets: [{ kind: "module", moduleId: host.id }],
				},
			],
			undefined,
			{ command: ["add", "orpc"] },
		);
	});

	it("adds oRPC to a host that records only its tRPC slot", async () => {
		const host: DiscoveredModule = {
			framework: "hono",
			id: "hono-host",
			packageName: "@acme/server",
			root: "apps/server",
			slots: { trpc: "src/routes/trpc.ts" },
			template: { id: "hono/base", version: 1 },
			type: "app",
		};

		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({
				config: { slug: "acme", backend: "hono", web: "tanstack-router" },
				modules: [host],
			}),
		);

		await runAdd("orpc", {});

		expect(promptMocks.logError).not.toHaveBeenCalled();
		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", backend: "hono", web: "tanstack-router", rpc: "orpc" },
			[
				{
					definitionId: "orpc",
					targets: [{ kind: "module", moduleId: host.id }],
				},
			],
			undefined,
			{ command: ["add", "orpc"] },
		);
	});

	it("searches the curated addon catalog when called without an id", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
		promptMocks.text.mockResolvedValue("tailwind");

		await onTerminal(() => runAdd(undefined, {}));

		expect(promptMocks.text).toHaveBeenCalledWith({
			message: "Search for an addon (leave blank to browse).",
			placeholder: "tailwind, auth, trpc...",
		});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
		expect(lifecycleMocks.loadManagedProject).toHaveBeenCalledWith(".", "add");
		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", style: "tailwind", web: "nextjs" },
			[{ definitionId: "tailwind", targets: [{ kind: "project" }] }],
			undefined,
			{ command: ["add", "tailwind"] },
		);
	});

	it("offers every visible addon when the search is left blank", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
		promptMocks.text.mockResolvedValue("");
		promptMocks.select.mockResolvedValue("tailwind");

		await onTerminal(() => runAdd(undefined, {}));

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Which addon do you want to add?",
			options: listVisibleAddons().map((entry) => ({
				hint: entry.summary,
				label: entry.name,
				value: entry.id,
			})),
		});

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", style: "tailwind", web: "nextjs" },
			[{ definitionId: "tailwind", targets: [{ kind: "project" }] }],
			undefined,
			{ command: ["add", "tailwind"] },
		);
	});

	it("keeps hidden addons out of the search results", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
			promptMocks.text.mockResolvedValue("root");

			await expect(onTerminal(() => runAdd(undefined, {}))).rejects.toThrow(
				"exit:1",
			);

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"We couldn't find an addon matching that search.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("keeps announced addons out of the search results", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
			promptMocks.text.mockResolvedValue("authjs");

			await expect(onTerminal(() => runAdd(undefined, {}))).rejects.toThrow(
				"exit:1",
			);

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"We couldn't find an addon matching that search.",
			);

			expect(promptMocks.select).not.toHaveBeenCalled();
			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("cancels the run when the addon search is dismissed", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
			const cancelSentinel = Symbol("cancelled");
			promptMocks.text.mockResolvedValue(cancelSentinel);
			promptMocks.isCancel.mockImplementation(
				(value: unknown) => value === cancelSentinel,
			);

			await expect(onTerminal(() => runAdd(undefined, {}))).rejects.toThrow(
				"exit:1",
			);

			expect(promptMocks.cancel).toHaveBeenCalledWith(
				"You've extinguished the forge.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("installs a project-level addon without prompting even when multiple modules exist", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ modules: [appModule, adminModule] }),
		);

		await runAdd("tailwind", {});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", style: "tailwind", web: "nextjs" },
			[{ definitionId: "tailwind", targets: [{ kind: "project" }] }],
			undefined,
			{ command: ["add", "tailwind"] },
		);
	});

	it("sets the mapped config field when adding an orm", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

		await runAdd("prisma", {});

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ orm: "prisma", slug: "acme", web: "nextjs" },
			[{ definitionId: "prisma", targets: [{ kind: "project" }] }],
			undefined,
			{ command: ["add", "prisma"] },
		);
	});

	it.each([false, true])(
		"switches Biome to Oxc with no-install %s",
		async (noInstall) => {
			const project = managedProject({
				config: { slug: "acme", web: "nextjs", linter: "biome" },
				installs: [
					{ definitionId: "biome", targets: [{ kind: "project" }] },
					{ definitionId: "prisma", targets: [{ kind: "project" }] },
				],
			});

			lifecycleMocks.loadManagedProject.mockResolvedValue(project);

			await runAdd("oxc", { "no-install": noInstall, "accept-forge": true });

			expect(switchMocks.runSwitch).toHaveBeenCalledExactlyOnceWith(project, {
				addon: expect.objectContaining({ id: "oxc" }),
				holder: expect.objectContaining({ id: "biome" }),
				command: ["add", "oxc"],
				installs: [
					{ definitionId: "prisma", targets: [{ kind: "project" }] },
					{ definitionId: "oxc", targets: [{ kind: "project" }] },
				],
				noInstall,
				resolution: [{ resolutionPolicy: "accept-forge" }],
			});

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		},
	);

	it("rejects adding a second orm instead of swapping", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(
				managedProject({
					config: { orm: "drizzle", slug: "acme", web: "nextjs" },
					installs: [
						{ definitionId: "drizzle", targets: [{ kind: "project" }] },
					],
				}),
			);

			await expect(runAdd("prisma", {})).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"This project already uses Drizzle.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
			expect(switchMocks.runSwitch).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("refuses to switch package managers", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

			await expect(runAdd("yarn", {})).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"We can't switch package managers yet.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("requires an orm before adding better-auth", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

			await expect(runAdd("better-auth", {})).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"You need to add an ORM before you can use Better Auth.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("requires a style before adding the ui package", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

			await expect(runAdd("ui", {})).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				"You need a web app with Tailwind CSS before you can use the UI package.",
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("adds better-auth once an orm is installed", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({
				config: { orm: "drizzle", slug: "acme", web: "nextjs" },
				installs: [{ definitionId: "drizzle", targets: [{ kind: "project" }] }],
			}),
		);

		await runAdd("better-auth", {});

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{
				authentication: "better-auth",
				orm: "drizzle",
				slug: "acme",
				web: "nextjs",
			},
			[
				{ definitionId: "drizzle", targets: [{ kind: "project" }] },
				{
					definitionId: "better-auth",
					targets: [{ kind: "module", moduleId: appModule.id }],
				},
			],
			undefined,
			{ command: ["add", "better-auth"] },
		);
	});

	it("records opt-in addons on the config so contributions stay in sync", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ config: { addons: ["lefthook"], slug: "acme" } }),
		);

		await runAdd("commitlint", {});

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ addons: ["lefthook", "commitlint"], slug: "acme" },
			[{ definitionId: "commitlint", targets: [{ kind: "project" }] }],
			undefined,
			{ command: ["add", "commitlint"] },
		);
	});

	it("installs a compatible addon into the only matching module without prompting", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

		await runAdd("mock-single", {});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", web: "nextjs" },
			[
				{
					definitionId: "mock-single",
					targets: [{ kind: "module", moduleId: appModule.id }],
				},
			],
			undefined,
			{ command: ["add", "mock-single"] },
		);
	});

	it("uses the first compatible module for a single-target addon", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ modules: [appModule, adminModule] }),
		);

		await runAdd("mock-single", {});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", web: "nextjs" },
			[
				{
					definitionId: "mock-single",
					targets: [{ kind: "module", moduleId: appModule.id }],
				},
			],
			undefined,
			{ command: ["add", "mock-single"] },
		);
	});

	it("skips package modules when adding an adapter addon", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ modules: [packageModule, appModule] }),
		);

		await runAdd("trpc", {});

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ rpc: "trpc", slug: "acme", web: "nextjs" },
			[
				{
					definitionId: "trpc",
					targets: [{ kind: "module", moduleId: appModule.id }],
				},
			],
			undefined,
			{ command: ["add", "trpc"] },
		);
	});

	it("replaces the install record with the first compatible module", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({
				installs: [
					{ definitionId: "tailwind", targets: [{ kind: "project" }] },
					{
						definitionId: "mock-single",
						targets: [{ kind: "module", moduleId: appModule.id }],
					},
				],
				modules: [adminModule, appModule],
			}),
		);

		await runAdd("mock-single", {});

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", web: "nextjs" },
			[
				{ definitionId: "tailwind", targets: [{ kind: "project" }] },
				{
					definitionId: "mock-single",
					targets: [{ kind: "module", moduleId: adminModule.id }],
				},
			],
			undefined,
			{ command: ["add", "mock-single"] },
		);
	});

	it("records every compatible module for a multiple-target addon", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ modules: [appModule, adminModule] }),
		);

		await runAdd("mock-multi", {});

		expect(promptMocks.select).not.toHaveBeenCalled();
		expect(promptMocks.multiselect).not.toHaveBeenCalled();
		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", web: "nextjs" },
			[
				{
					definitionId: "mock-multi",
					targets: [
						{ kind: "module", moduleId: appModule.id },
						{ kind: "module", moduleId: adminModule.id },
					],
				},
			],
			undefined,
			{ command: ["add", "mock-multi"] },
		);
	});

	it("merges new module targets into an existing multi-target install without duplicates", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({
				installs: [
					{ definitionId: "tailwind", targets: [{ kind: "project" }] },
					{
						definitionId: "mock-multi",
						targets: [{ kind: "module", moduleId: appModule.id }],
					},
				],
				modules: [appModule, adminModule],
			}),
		);

		promptMocks.multiselect.mockResolvedValue([appModule.id, adminModule.id]);

		await runAdd("mock-multi", {});

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", web: "nextjs" },
			[
				{ definitionId: "tailwind", targets: [{ kind: "project" }] },
				{
					definitionId: "mock-multi",
					targets: [
						{ kind: "module", moduleId: appModule.id },
						{ kind: "module", moduleId: adminModule.id },
					],
				},
			],
			undefined,
			{ command: ["add", "mock-multi"] },
		);
	});

	it("leaves the project untouched when re-adding an installed addon", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({
				config: { slug: "acme", style: "tailwind", web: "nextjs" },
				installs: [
					{ definitionId: "tailwind", targets: [{ kind: "project" }] },
				],
			}),
		);

		await runAdd("tailwind", {});

		expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		expect(promptMocks.logInfo).toHaveBeenCalledWith(
			"Tailwind CSS is already installed.",
		);
	});

	it("shows a friendly error when no module is compatible", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(
				managedProject({ modules: [reactRouterModule] }),
			);

			await expect(runAdd("mock-single", {})).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				'We couldn\'t find a compatible target for "Mock Single".',
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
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

			const loaded = registryWith({ addons: [addon], adapters: [adapter] });
			const registry = vi
				.spyOn(generators, "loadDefinitionRegistry")
				.mockReturnValue(loaded);

			const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
				throw new Error(`exit:${code ?? 0}`);
			});

			if (reactRouterModule.type !== "app")
				throw new Error("Expected app fixture");

			lifecycleMocks.loadManagedProject.mockResolvedValue(
				managedProject({ modules: [{ ...reactRouterModule, framework }] }),
			);

			try {
				await expect(runAdd(addon.id, {})).rejects.toThrow("exit:1");

				expect(promptMocks.logError).toHaveBeenCalledExactlyOnceWith(
					`Adapter Only does not support ${name} yet.`,
				);

				expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
				expect(switchMocks.runSwitch).not.toHaveBeenCalled();
			} finally {
				registry.mockRestore();
				exit.mockRestore();
			}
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

		const loaded = registryWith({
			addons: [addon],
			adapters: [
				defineAdapter<ForgeConfig>({
					addon: addon.id,
					framework: "nextjs",
					contribute: () => [],
				}),
			],
		});

		const registry = vi
			.spyOn(generators, "loadDefinitionRegistry")
			.mockReturnValue(loaded);

		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ modules: [packageModule] }),
		);

		try {
			await expect(runAdd(addon.id, {})).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledExactlyOnceWith(
				'We couldn\'t find a compatible target for "No Targets".',
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
			expect(switchMocks.runSwitch).not.toHaveBeenCalled();
		} finally {
			registry.mockRestore();
			exit.mockRestore();
		}
	});

	it("applies target predicates when adding directly", async () => {
		const addon = defineAddon<ForgeConfig>({
			id: "admin-only",
			name: "Admin Only",
			version: "1.0.0",
			category: "tooling",
			compatibility: { app: { frameworks: ["nextjs"] } },
			exclusive: false,
			targetMode: "multiple",
			target: (_config, module) => module.id === adminModule.id,
			when: () => false,
			contribute: () => [],
		});

		const loaded = registryWith({ addons: [addon] });
		const registry = vi
			.spyOn(generators, "loadDefinitionRegistry")
			.mockReturnValue(loaded);

		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({ modules: [appModule, adminModule] }),
		);

		try {
			await runAdd(addon.id, {});
		} finally {
			registry.mockRestore();
		}

		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ slug: "acme", web: "nextjs" },
			[
				{
					definitionId: addon.id,
					targets: [{ kind: "module", moduleId: adminModule.id }],
				},
			],
			undefined,
			{ command: ["add", "admin-only"] },
		);
	});

	it("refuses to add Hono to an existing project", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
			await expect(runAdd("hono", {})).rejects.toThrow("exit:1");
			expect(promptMocks.logError).toHaveBeenCalledWith(
				"We can't add a backend framework to an existing project yet.",
			);
		} finally {
			exit.mockRestore();
		}
	});

	it("refuses to add Expo to an existing project", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());
			await expect(runAdd("expo", {})).rejects.toThrow("exit:1");
			expect(promptMocks.logError).toHaveBeenCalledWith(
				"We can't add a mobile framework to an existing project yet.",
			);
		} finally {
			exit.mockRestore();
		}
	});

	it("adds tRPC to a React Router module", async () => {
		lifecycleMocks.loadManagedProject.mockResolvedValue(
			managedProject({
				config: { backend: "self", slug: "acme", web: "react-router" },
				modules: [packageModule, reactRouterModule],
			}),
		);

		await runAdd("trpc", {});

		expect(promptMocks.logError).not.toHaveBeenCalled();
		expect(lifecycleMocks.applyInstalledPlan).toHaveBeenCalledWith(
			".",
			{ backend: "self", rpc: "trpc", slug: "acme", web: "react-router" },
			[
				{
					definitionId: "trpc",
					targets: [{ kind: "module", moduleId: reactRouterModule.id }],
				},
			],
			undefined,
			{ command: ["add", "trpc"] },
		);
	});

	it("shows a friendly error when the addon id is unknown", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

			await expect(runAdd("missing", {})).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				'We couldn\'t find the "missing" addon.',
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});

	it("shows the unavailable message for an announced addon id", async () => {
		const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		try {
			lifecycleMocks.loadManagedProject.mockResolvedValue(managedProject());

			await expect(runAdd("authjs", {})).rejects.toThrow("exit:1");

			expect(promptMocks.logError).toHaveBeenCalledWith(
				'"Auth.js" isn\'t available yet.',
			);

			expect(lifecycleMocks.applyInstalledPlan).not.toHaveBeenCalled();
		} finally {
			exit.mockRestore();
		}
	});
});
