import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { InstallRecord, Manifest } from "@ryuugg/core";
import type { AuthMethod, ForgeConfig } from "@ryuugg/generators";
import * as generators from "@ryuugg/generators";
import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { runRemove } from "../src/commands/remove";
import { endRun } from "../src/run";
import { CommandEnd } from "../src/runtime";
import { failingAddonRegistry, planningFailures } from "./lifecycle-fixtures";
import {
	deleteApp,
	editLockfile,
	editManifest,
	forgeState,
	generatedProjects,
	knownAt,
	moduleIdAt,
	moveApp,
	readManifest,
	targetsOf,
} from "./project-fixtures";

const promptMocks = vi.hoisted(() => ({
	intro: vi.fn(),
	logError: vi.fn(),
	logInfo: vi.fn(),
	logSuccess: vi.fn(),
	logWarn: vi.fn(),
	multiselect: vi.fn(),
	select: vi.fn(),
	text: vi.fn(),
}));

vi.mock("@clack/prompts", () => ({
	intro: promptMocks.intro,
	isCancel: () => false,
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

const projects = generatedProjects("remove");
afterAll(projects.cleanup);

const nextjs = {
	slug: "acme",
	packageManager: "pnpm",
	web: "nextjs",
} satisfies ForgeConfig;

const withAdmin = {
	...nextjs,
	webApps: [{ name: "admin", framework: "nextjs" }],
} satisfies ForgeConfig;

const tailwind = { ...nextjs, style: "tailwind" } satisfies ForgeConfig;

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

async function installAlso(projectRoot: string, record: InstallRecord) {
	await editManifest(projectRoot, (manifest) => ({
		...manifest,
		installs: [...manifest.installs, record],
	}));
}

async function editRecords(
	projectRoot: string,
	edit: (records: Manifest["modules"]) => Manifest["modules"],
) {
	await editManifest(projectRoot, (manifest) => ({
		...manifest,
		modules: edit(manifest.modules),
	}));
}

function withoutRecord(id: string) {
	return (records: Manifest["modules"]) =>
		Object.fromEntries(
			Object.entries(records).filter(([recordId]) => recordId !== id),
		);
}

async function exists(projectRoot: string, path: string) {
	return readFile(join(projectRoot, path)).then(
		() => true,
		() => false,
	);
}

async function edit(projectRoot: string, path: string) {
	const file = join(projectRoot, path);
	const content = await readFile(file, "utf-8");
	await writeFile(
		file,
		path.endsWith(".json")
			? content.replace(/^\{/, '{\n\t"custom": true,')
			: `${content}\n// mine\n`,
	);
}

describe("remove command", () => {
	beforeEach(() => {
		endRun();
		vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit:${code ?? 0}`);
		});

		for (const mock of Object.values(promptMocks)) mock.mockReset();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it.each(planningFailures)(
		"prints planning failure: $message",
		async ({ failure, message }) => {
			await projects.inProject(
				{ ...nextjs, addons: ["vitest"] },
				async (root) => {
					await installAlso(root, {
						definitionId: "test-refusal",
						targets: [{ kind: "project" }],
					});

					vi.spyOn(generators, "loadDefinitionRegistry").mockReturnValue(
						failingAddonRegistry(failure),
					);

					await refusesUnchanged(root, () => runRemove("vitest", {}), message);
				},
			);

			expect(promptMocks.logError).toHaveBeenCalledOnce();
			expect(promptMocks.logSuccess).not.toHaveBeenCalled();
		},
	);

	it("reports a removed secondary name clearly on rerun", async () => {
		await projects.inProject(nextjs, (root) =>
			refusesUnchanged(
				root,
				() => runRemove("site", { yes: true }),
				'We couldn\'t find "site" in this project.',
			),
		);
	});

	it.each(["admin", "apps/admin", "the module id", "react-router"])(
		"removes a secondary app by %s and strips only its install targets",
		async (requested) => {
			await projects.inProject(
				{ ...nextjs, webApps: [{ name: "admin", framework: "react-router" }] },
				async (root) => {
					const web = await moduleIdAt(root, "apps/web");
					const admin = await moduleIdAt(root, "apps/admin");
					await installAlso(root, {
						definitionId: "mock-multi",
						targets: [
							{ kind: "module", moduleId: web },
							{ kind: "module", moduleId: admin },
						],
					});

					const requestedId = requested === "the module id" ? admin : requested;
					await runRemove(requestedId, { yes: true });

					expect((await readManifest(root)).config.webApps).toEqual([]);
					expect(await targetsOf(root, "mock-multi")).toEqual([
						{ kind: "module", moduleId: web },
					]);

					expect(await exists(root, "apps/admin/forge.json")).toBe(false);
					expect(await exists(root, "apps/web/forge.json")).toBe(true);
				},
			);
		},
	);

	it.each([
		{ root: "sites/admin", recordedRoot: undefined },
		{ root: "sites/admin", recordedRoot: "sites/admin" },
		{ root: "sites/dashboard", recordedRoot: "sites/admin" },
		{ root: "sites/dashboard", recordedRoot: "apps/admin" },
	])(
		"removes an adopted secondary at $root with recorded root $recordedRoot",
		async ({ root: appRoot, recordedRoot }) => {
			await projects.inProject(withAdmin, async (root) => {
				const admin = await moduleIdAt(root, "apps/admin");
				await knownAt(
					root,
					admin,
					"apps/admin",
					recordedRoot ?? appRoot,
					recordedRoot !== undefined,
				);

				await moveApp(root, "apps/admin", appRoot, "@company/control-panel");

				await runRemove("admin", { yes: true });

				expect((await readManifest(root)).config.webApps).toEqual([]);
				expect(await exists(root, `${appRoot}/forge.json`)).toBe(false);
				expect(await exists(root, "apps/web/forge.json")).toBe(true);
			});
		},
	);

	it("removes a regenerated route tree from an older lockfile at the root the app moved to", async () => {
		await projects.inProject(
			{
				...nextjs,
				web: "tanstack-router",
				webApps: [{ name: "admin", framework: "tanstack-router" }],
			},
			async (root) => {
				const webTree = await readFile(
					join(root, "apps/web/src/routeTree.gen.ts"),
					"utf-8",
				);

				await editLockfile(root, (id, artifact) => {
					if (!artifact.path.startsWith("apps/admin/")) return [id, artifact];
					const { generated: _generated, ...older } = artifact;
					return [id, older];
				});

				await moveApp(root, "apps/admin", "sites/dashboard");
				await writeFile(
					join(root, "sites/dashboard/src/routeTree.gen.ts"),
					"export const routeTree = regenerated;\n",
				);

				await runRemove("admin", { yes: true });

				expect(await exists(root, "sites/dashboard/src/routeTree.gen.ts")).toBe(
					false,
				);

				expect(
					await readFile(join(root, "apps/web/src/routeTree.gen.ts"), "utf-8"),
				).toBe(webTree);
			},
		);

		expect(promptMocks.logInfo).not.toHaveBeenCalledWith(
			expect.stringContaining("We kept your edited"),
		);
	});

	it.each([
		{ root: "apps/admin", packageName: "@company/control", recorded: false },
		{ root: "sites/control", packageName: "@acme/admin", recorded: false },
		{ root: "sites/control", packageName: "@company/control", recorded: true },
	])(
		"prefers explicit secondary identity at $root over a shared basename",
		async ({ root: appRoot, packageName, recorded }) => {
			await projects.inProject(
				{
					...nextjs,
					webApps: [
						{ name: "admin", framework: "nextjs" },
						{ name: "other", framework: "nextjs" },
					],
				},
				async (root) => {
					const admin = await moduleIdAt(root, "apps/admin");
					const other = await moduleIdAt(root, "apps/other");
					await knownAt(root, other, "apps/other", "tools/admin", true);
					await moveApp(root, "apps/other", "tools/admin", "@company/other");

					if (!recorded)
						await knownAt(root, admin, "apps/admin", appRoot, false);

					await moveApp(root, "apps/admin", appRoot, packageName);

					await runRemove("admin", { yes: true });

					expect(await exists(root, `${appRoot}/forge.json`)).toBe(false);
					expect(await exists(root, "tools/admin/forge.json")).toBe(true);
				},
			);
		},
	);

	it.each(["legacy-console", "@company/legacy-console"])(
		"finds an adopted secondary named after its package %s",
		async (packageName) => {
			await projects.inProject(
				{
					...nextjs,
					webApps: [{ name: "legacy-console", framework: "nextjs" }],
				},
				async (root) => {
					const app = await moduleIdAt(root, "apps/legacy-console");
					await knownAt(root, app, "apps/legacy-console", "sites/admin", false);
					await moveApp(
						root,
						"apps/legacy-console",
						"sites/admin",
						packageName,
					);

					await runRemove("legacy-console", { yes: true });

					expect((await readManifest(root)).config.webApps).toEqual([]);
					expect(await exists(root, "sites/admin/forge.json")).toBe(false);
					expect(await exists(root, "apps/web/forge.json")).toBe(true);
				},
			);
		},
	);

	it("refuses when the canonical root and the generated package name point at different apps", async () => {
		await projects.inProject(
			{
				...nextjs,
				webApps: [
					{ name: "admin", framework: "nextjs" },
					{ name: "dashboard", framework: "nextjs" },
				],
			},
			async (root) => {
				await moveApp(root, "apps/admin", "apps/admin", "@acme/console");
				await moveApp(root, "apps/dashboard", "apps/dashboard", "@acme/admin");

				await refusesUnchanged(
					root,
					() => runRemove("admin", { yes: true }),
					'We can\'t identify one managed web app named "admin".',
				);
			},
		);
	});

	it("removes a secondary whose directory is gone through its manifest record", async () => {
		await projects.inProject(withAdmin, async (root) => {
			const web = await moduleIdAt(root, "apps/web");
			const admin = await moduleIdAt(root, "apps/admin");
			await installAlso(root, {
				definitionId: "mock-multi",
				targets: [
					{ kind: "module", moduleId: web },
					{ kind: "module", moduleId: admin },
				],
			});

			await installAlso(root, {
				definitionId: "mock-single",
				targets: [{ kind: "module", moduleId: admin }],
			});

			await deleteApp(root, "apps/admin");

			await runRemove("admin", { yes: true });

			const manifest = await readManifest(root);
			expect(manifest.config.webApps).toEqual([]);
			expect(manifest.modules[admin]).toBeUndefined();
			expect(await targetsOf(root, "mock-single")).toBeUndefined();
			expect(await targetsOf(root, "mock-multi")).toEqual([
				{ kind: "module", moduleId: web },
			]);
		});
	});

	it("drops a configured secondary with no record and no module from the config", async () => {
		await projects.inProject(withAdmin, async (root) => {
			const admin = await moduleIdAt(root, "apps/admin");
			await deleteApp(root, "apps/admin");
			await editRecords(root, withoutRecord(admin));
			const before = await readManifest(root);

			await runRemove("admin", { yes: true, "accept-forge": true });

			const after = await readManifest(root);
			expect(after.config.webApps).toEqual([]);
			expect(after.installs).toEqual(before.installs);
		});
	});

	it("refuses a missing secondary whose records are ambiguous", async () => {
		await projects.inProject(withAdmin, async (root) => {
			const admin = await moduleIdAt(root, "apps/admin");
			await deleteApp(root, "apps/admin");
			await editRecords(root, (records) => ({
				...withoutRecord(admin)(records),
				sitea: { definitionIds: ["nextjs/base"], root: "sites/admin" },
				toola: { definitionIds: ["nextjs/base"], root: "tools/admin" },
			}));

			await refusesUnchanged(
				root,
				() => runRemove("admin", { yes: true }),
				'We can\'t identify one managed web app named "admin".',
			);
		});
	});

	describe("a web app named after an installed addon", () => {
		const biome = {
			...nextjs,
			linter: "biome",
			webApps: [{ name: "biome", framework: "nextjs" }],
		} satisfies ForgeConfig;

		it("asks which one and removes the addon when the user picks it", async () => {
			await projects.inProject(biome, async (root) => {
				promptMocks.select.mockResolvedValue("addon");

				await onTerminal(() => runRemove("biome", {}));

				const manifest = await readManifest(root);
				expect(manifest.config.linter).toBeUndefined();
				expect(manifest.config.webApps).toEqual([
					{ name: "biome", framework: "nextjs", port: 3002 },
				]);

				expect(await targetsOf(root, "biome")).toBeUndefined();
				expect(await exists(root, "apps/biome/forge.json")).toBe(true);
			});

			expect(promptMocks.select).toHaveBeenCalledWith({
				message: "Do you want to remove the biome web app or the Biome addon?",
				initialValue: "app",
				options: [
					{ label: "The biome web app", value: "app" },
					{ label: "The Biome addon", value: "addon" },
				],
			});
		});

		it("removes the app when the user picks it", async () => {
			await projects.inProject(biome, async (root) => {
				promptMocks.select.mockResolvedValue("app");

				await onTerminal(() => runRemove("biome", {}));

				const manifest = await readManifest(root);
				expect(manifest.config.linter).toBe("biome");
				expect(manifest.config.webApps).toEqual([]);
				expect(await exists(root, "apps/biome/forge.json")).toBe(false);
			});

			expect(promptMocks.logInfo).not.toHaveBeenCalled();
		});

		it("removes the app without asking under --yes and names the addon", async () => {
			await projects.inProject(biome, async (root) => {
				await onTerminal(() => runRemove("biome", { yes: true }));

				const manifest = await readManifest(root);
				expect(manifest.config.linter).toBe("biome");
				expect(manifest.config.webApps).toEqual([]);
			});

			expect(promptMocks.select).not.toHaveBeenCalled();
			expect(promptMocks.intro).not.toHaveBeenCalled();
			expect(promptMocks.logInfo).toHaveBeenCalledWith(
				"The Biome addon is still installed. Run forge remove without a name to choose it.",
			);
		});

		it("does not ask when no installed addon shares the name", async () => {
			await projects.inProject(
				{ ...nextjs, webApps: [{ name: "biome", framework: "nextjs" }] },
				async (root) => {
					await onTerminal(() => runRemove("biome", {}));
					expect((await readManifest(root)).config.webApps).toEqual([]);
				},
			);

			expect(promptMocks.select).not.toHaveBeenCalled();
			expect(promptMocks.logInfo).not.toHaveBeenCalled();
		});
	});

	it.each([
		{
			edited: ["apps/admin/app/page.tsx"],
			sentence: "We kept your edited file at apps/admin/app/page.tsx.",
		},
		{
			edited: ["apps/admin/app/page.tsx", "apps/admin/package.json"],
			sentence:
				"We kept your edited files at apps/admin/app/page.tsx and apps/admin/package.json.",
		},
	])(
		"names the edited files it kept: $sentence",
		async ({ edited, sentence }) => {
			await projects.inProject(withAdmin, async (root) => {
				for (const path of edited) await edit(root, path);
				await runRemove("admin", { yes: true });
				for (const path of edited) expect(await exists(root, path)).toBe(true);
			});

			expect(promptMocks.logInfo).toHaveBeenCalledWith(sentence);
		},
	);

	it.each([
		{
			label: "a client with another client left",
			clients: ["admin", "docs"],
			webApps: [
				{ name: "admin", framework: "nextjs", client: true, port: 3002 },
				{ name: "site", framework: "nextjs", port: 3004 },
			],
			info: [
				'Remove http://localhost:3003 from WEB_URLS in .env. With only local apps, that leaves WEB_URLS="http://localhost:3002".',
			],
		},
		{
			label: "the last client",
			clients: ["docs"],
			webApps: [
				{ name: "admin", framework: "nextjs", port: 3002 },
				{ name: "site", framework: "nextjs", port: 3004 },
			],
			info: [
				"Remove WEB_URLS from .env: no secondary web app calls the API now.",
			],
		},
		{
			label: "an app that is not a client",
			clients: ["admin", "site"],
			webApps: [
				{ name: "admin", framework: "nextjs", client: true, port: 3002 },
				{ name: "site", framework: "nextjs", client: true, port: 3004 },
			],
			info: [],
		},
	] satisfies ReadonlyArray<{
		label: string;
		clients: ReadonlyArray<string>;
		webApps: ForgeConfig["webApps"];
		info: ReadonlyArray<string>;
	}>)(
		"keeps survivor ports and reports removing $label",
		async ({ clients, webApps, info }) => {
			const portless: NonNullable<ForgeConfig["webApps"]> = [
				"admin",
				"docs",
				"site",
			].map((name) => ({
				name,
				framework: "nextjs",
				...(clients.includes(name) ? { client: true } : {}),
			}));

			await projects.inProject(
				{ ...nextjs, webApps: portless },
				async (root) => {
					await editManifest(root, (manifest) => ({
						...manifest,
						config: { ...manifest.config, webApps: portless },
					}));

					await runRemove("docs", { yes: true });

					expect((await readManifest(root)).config.webApps).toEqual(webApps);
				},
			);

			expect(promptMocks.logSuccess).toHaveBeenCalledExactlyOnceWith(
				expect.stringMatching(/^We removed the docs web app\./),
			);

			expect(promptMocks.logInfo.mock.calls).toEqual(
				info.map((sentence) => [sentence]),
			);
		},
	);

	it("names the recorded origin of a removed client", async () => {
		const webApps = [
			{ name: "admin", framework: "nextjs", client: true, port: 3002 },
			{ name: "docs", framework: "nextjs", client: true, port: 3007 },
			{ name: "site", framework: "nextjs", client: true, port: 3004 },
		] satisfies ForgeConfig["webApps"];

		await projects.inProject({ ...nextjs, webApps }, async () => {
			await runRemove("docs", { yes: true });
		});

		expect(promptMocks.logInfo.mock.calls).toEqual([
			[
				'Remove http://localhost:3007 from WEB_URLS in .env. With only local apps, that leaves WEB_URLS="http://localhost:3002,http://localhost:3004".',
			],
		]);
	});

	it("reports the removal, then the env line, then the kept files", async () => {
		await projects.inProject(
			{
				...nextjs,
				webApps: [{ name: "admin", framework: "nextjs", client: true }],
			},
			async (root) => {
				await edit(root, "apps/admin/app/page.tsx");
				await runRemove("admin", { yes: true });
			},
		);

		expect(promptMocks.logInfo.mock.calls).toEqual([
			["Remove WEB_URLS from .env: no secondary web app calls the API now."],
			["We kept your edited file at apps/admin/app/page.tsx."],
		]);

		expect(promptMocks.logSuccess.mock.invocationCallOrder[0]).toBeLessThan(
			promptMocks.logInfo.mock.invocationCallOrder[0] ?? 0,
		);
	});

	it("reports the removal of a secondary whose directory is gone", async () => {
		await projects.inProject(
			{
				...nextjs,
				webApps: [{ name: "admin", framework: "nextjs", client: true }],
			},
			async (root) => {
				await deleteApp(root, "apps/admin");
				await runRemove("admin", { yes: true });
			},
		);

		expect(promptMocks.logSuccess).toHaveBeenCalledExactlyOnceWith(
			expect.stringMatching(/^We removed the admin web app\./),
		);

		expect(promptMocks.logInfo.mock.calls).toEqual([
			["Remove WEB_URLS from .env: no secondary web app calls the API now."],
		]);
	});

	it("prints nothing more when a pending rename stops the removal", async () => {
		await projects.inProject(
			{
				...nextjs,
				webApps: [
					{ name: "admin", framework: "nextjs", client: true },
					{ name: "docs", framework: "nextjs" },
				],
			},
			async (root) => {
				await editManifest(root, (manifest) => ({
					...manifest,
					config: {
						...manifest.config,
						webApps: [
							{ name: "admin", framework: "nextjs", client: true, port: 3002 },
							{ name: "guide", framework: "nextjs", port: 3003 },
						],
					},
				}));

				await refusesUnchanged(
					root,
					() => runRemove("admin", { yes: true }),
					"Run forge update first to move apps/docs to apps/guide.",
				);
			},
		);

		expect(promptMocks.logSuccess).not.toHaveBeenCalled();
		expect(promptMocks.logInfo).not.toHaveBeenCalled();
	});

	it("refuses ambiguous adopted secondary roots", async () => {
		await projects.inProject(
			{
				...nextjs,
				webApps: [
					{ name: "admin", framework: "nextjs" },
					{ name: "other", framework: "nextjs" },
				],
			},
			async (root) => {
				const admin = await moduleIdAt(root, "apps/admin");
				const other = await moduleIdAt(root, "apps/other");

				await knownAt(root, admin, "apps/admin", "sites/admin", false);
				await knownAt(root, other, "apps/other", "tools/admin", false);
				await moveApp(root, "apps/admin", "sites/admin", "@company/control");
				await moveApp(root, "apps/other", "tools/admin", "@company/other");

				await refusesUnchanged(
					root,
					() => runRemove("admin", { yes: true }),
					'We can\'t identify one managed web app named "admin".',
				);
			},
		);
	});

	it("refuses when a secondary's identity resolves to the primary app", async () => {
		await projects.inProject(withAdmin, async (root) => {
			const admin = await moduleIdAt(root, "apps/admin");
			await deleteApp(root, "apps/admin");
			await editRecords(root, withoutRecord(admin));
			await moveApp(root, "apps/web", "apps/web", "@acme/admin");

			await refusesUnchanged(
				root,
				() => runRemove("admin", { yes: true }),
				"We can't remove the primary web app.",
			);
		});
	});

	it.each(["vault", "primary", "apps/vault", "the module id", "nextjs"])(
		"refuses to remove custom primary web app by %s",
		async (requested) => {
			await projects.inProject(
				{
					...nextjs,
					webName: "vault",
					webApps: [{ name: "web", framework: "nextjs" }],
				},
				async (root) => {
					const requestedId =
						requested === "the module id"
							? await moduleIdAt(root, "apps/vault")
							: requested;

					await refusesUnchanged(
						root,
						() => runRemove(requestedId, { yes: true }),
						requested === "nextjs"
							? "We can't remove the primary web app. Pass a secondary app name instead."
							: "We can't remove the primary web app.",
					);
				},
			);
		},
	);

	it("removes a secondary named web without removing the custom primary", async () => {
		await projects.inProject(
			{
				...nextjs,
				webName: "vault",
				webApps: [{ name: "web", framework: "nextjs" }],
			},
			async (root) => {
				await runRemove("web", { yes: true });

				const { config } = await readManifest(root);
				expect(config.webName).toBe("vault");
				expect(config.webApps).toEqual([]);
				expect(await exists(root, "apps/web/forge.json")).toBe(false);
				expect(await exists(root, "apps/vault/forge.json")).toBe(true);
			},
		);
	});

	it.each(["web", "primary", "apps/web", "the module id", "nextjs"])(
		"refuses to remove primary web app by %s",
		async (requested) => {
			await projects.inProject(withAdmin, async (root) => {
				const requestedId =
					requested === "the module id"
						? await moduleIdAt(root, "apps/web")
						: requested;

				await refusesUnchanged(
					root,
					() => runRemove(requestedId, { yes: true }),
					requested === "nextjs"
						? "We can't remove the primary web app. Pass a secondary app name instead."
						: "We can't remove the primary web app.",
				);
			});
		},
	);

	it("prompts from installed addons when called without an id", async () => {
		await projects.inProject(tailwind, async (root) => {
			promptMocks.select.mockResolvedValue("tailwind");

			await onTerminal(() => runRemove(undefined, {}));

			const manifest = await readManifest(root);
			expect(manifest.config.style).toBeUndefined();
			expect(await targetsOf(root, "tailwind")).toBeUndefined();
		});

		expect(promptMocks.select).toHaveBeenCalledWith({
			message: "Which addon do you want to remove?",
			options: [
				"Set up pnpm workspace support.",
				"Add TypeScript project support.",
				"Add managed .gitignore entries.",
				"Create a shared UI package.",
				"Add Tailwind CSS support.",
			].map((hint) => expect.objectContaining({ hint })),
		});

		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});

	it("applies the conflict policy when removing an addon", async () => {
		await projects.inProject(tailwind, async (root) => {
			const packagePath = join(root, "apps/web/package.json");
			const userPackage = (await readFile(packagePath, "utf-8")).replace(
				/"tailwindcss": "[^"]+"/,
				'"tailwindcss": "user version"',
			);

			await writeFile(packagePath, userPackage);
			const before = await forgeState(root);

			await expect(runRemove("tailwind", {})).rejects.toBeInstanceOf(
				CommandEnd,
			);

			expect(await forgeState(root)).toEqual(before);
			expect(await readFile(packagePath, "utf-8")).toBe(userPackage);

			await runRemove("tailwind", { "accept-forge": true });

			expect((await readManifest(root)).config.style).toBeUndefined();
			expect(await readFile(packagePath, "utf-8")).not.toContain("tailwindcss");
		});
	});

	it("drops the ui package along with tailwind", async () => {
		await projects.inProject(tailwind, async (root) => {
			await runRemove("tailwind", {});

			const manifest = await readManifest(root);
			expect(manifest.config.style).toBeUndefined();
			expect(await targetsOf(root, "tailwind")).toBeUndefined();
			expect(await targetsOf(root, "ui")).toBeUndefined();
			expect(await exists(root, "packages/ui/forge.json")).toBe(false);
		});

		expect(promptMocks.logSuccess).toHaveBeenCalledExactlyOnceWith(
			expect.stringMatching(/^We removed Tailwind CSS and the UI package\./),
		);
	});

	it("names the edited ui files tailwind removal keeps", async () => {
		const kept = "packages/ui/src/styles/globals.css";
		await projects.inProject(tailwind, async (root) => {
			await edit(root, kept);
			await runRemove("tailwind", {});
			expect(await exists(root, kept)).toBe(true);
		});

		expect(promptMocks.logInfo).toHaveBeenCalledWith(
			`We kept your edited file at ${kept}.`,
		);
	});

	it("drops opt-in addons from the config when fully removed", async () => {
		await projects.inProject(
			{ ...nextjs, addons: ["commitlint", "lefthook"] },
			async (root) => {
				await runRemove("commitlint", {});

				expect((await readManifest(root)).config.addons).toEqual(["lefthook"]);
				expect(await targetsOf(root, "commitlint")).toBeUndefined();
				expect(await targetsOf(root, "lefthook")).toEqual([
					{ kind: "project" },
				]);
			},
		);

		expect(promptMocks.multiselect).not.toHaveBeenCalled();
	});

	it("prompts for module targets only when an addon is installed in multiple modules", async () => {
		await projects.inProject(withAdmin, async (root) => {
			const web = await moduleIdAt(root, "apps/web");
			const admin = await moduleIdAt(root, "apps/admin");
			await installAlso(root, {
				definitionId: "mock-multi",
				targets: [
					{ kind: "module", moduleId: web },
					{ kind: "module", moduleId: admin },
				],
			});

			promptMocks.multiselect.mockResolvedValue([web]);

			await onTerminal(() => runRemove("mock-multi", {}));

			expect(promptMocks.multiselect).toHaveBeenCalledWith({
				message: 'Where should we remove "Mock Multi" from?',
				options: [
					{ label: "@acme/web (apps/web)", value: web },
					{ label: "@acme/admin (apps/admin)", value: admin },
				],
				required: true,
			});

			expect(await targetsOf(root, "mock-multi")).toEqual([
				{ kind: "module", moduleId: admin },
			]);
		});

		expect(promptMocks.logSuccess).toHaveBeenCalledExactlyOnceWith(
			expect.stringMatching(
				/^We removed Mock Multi from @acme\/web \(apps\/web\)\./,
			),
		);
	});

	const emailRemovals: ReadonlyArray<{
		readonly authMethods: ReadonlyArray<AuthMethod>;
		readonly message: string;
	}> = [
		{
			authMethods: ["email-password", "magic-link", "email-otp"],
			message:
				"We can't remove email until you remove these sign-in methods: Magic link and Email OTP. Run forge remove magic-link and forge remove email-otp first.",
		},
		{
			authMethods: ["email-otp"],
			message:
				"We can't remove email until you remove this sign-in method: Email OTP. Run forge add email-password, then forge remove email-otp.",
		},
		{
			authMethods: ["passkey", "email-otp", "magic-link"],
			message:
				"We can't remove email until you remove these sign-in methods: Email OTP and Magic link. Run forge add email-password, then forge remove email-otp and forge remove magic-link.",
		},
		{
			authMethods: ["email-password", "email-otp", "magic-link"],
			message:
				"We can't remove email until you remove these sign-in methods: Email OTP and Magic link. Run forge remove email-otp and forge remove magic-link first.",
		},
	];

	const betterAuth = {
		...nextjs,
		authentication: "better-auth",
		database: "postgresql",
		emailProvider: "resend",
		orm: "drizzle",
	} satisfies ForgeConfig;

	it.each(emailRemovals)(
		"refuses to remove email while $authMethods sign in with it",
		async ({ authMethods, message }) => {
			await projects.inProject({ ...betterAuth, authMethods }, (root) =>
				refusesUnchanged(root, () => runRemove("email", {}), message),
			);
		},
	);

	it("removes email once no sign-in method uses it", async () => {
		await projects.inProject(
			{ ...betterAuth, authMethods: ["email-password"] },
			async (root) => {
				await runRemove("email", {});

				const { config } = await readManifest(root);
				expect(config.emailProvider).toBeUndefined();
				expect(config.authMethods).toEqual(["email-password"]);
				expect(await targetsOf(root, "email")).toBeUndefined();
			},
		);

		expect(promptMocks.logError).not.toHaveBeenCalled();
	});

	it.each([
		{
			id: "typescript",
			message: "We can't remove TypeScript because your Next.js app needs it.",
		},
		{ id: "pnpm", message: "We can't remove your package manager setup." },
		{
			id: "tailwind",
			message: 'We couldn\'t find "tailwind" in this project.',
		},
	])(
		"refuses to remove $id from a plain Next.js project",
		async ({ id, message }) => {
			await projects.inProject(nextjs, (root) =>
				refusesUnchanged(root, () => runRemove(id, {}), message),
			);
		},
	);

	it("shows a friendly error when an installed addon id is no longer known", async () => {
		await projects.inProject(nextjs, async (root) => {
			await installAlso(root, {
				definitionId: "stale",
				targets: [
					{ kind: "module", moduleId: await moduleIdAt(root, "apps/web") },
				],
			});

			await refusesUnchanged(
				root,
				() => runRemove("stale", {}),
				'We couldn\'t find "stale" in this project.',
			);
		});
	});
});
