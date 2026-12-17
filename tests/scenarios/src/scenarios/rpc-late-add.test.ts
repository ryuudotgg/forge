import type { Buffer } from "node:buffer";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizedProject } from "../byte-identity";
import {
	addAddon,
	createProject,
	type ScenarioProject,
	seedProject,
	withScenarioWorkspace,
} from "../utils/harness";

const hosts = [
	{ label: "nextjs", config: { web: "nextjs", style: "tailwind" } },
	{ label: "react-router", config: { web: "react-router", style: "tailwind" } },
	{
		label: "tanstack-start",
		config: { web: "tanstack-start", style: "tailwind" },
	},
	{
		label: "tanstack-router",
		config: { web: "tanstack-router", backend: "hono", style: "tailwind" },
	},
	{ label: "unstyled-react-router", config: { web: "react-router" } },
	{
		label: "hono-with-auth",
		config: {
			web: "tanstack-router",
			backend: "hono",
			orm: "drizzle",
			database: "postgresql",
			authentication: "better-auth",
			style: "tailwind",
		},
	},
] as const;

const providers = ["orpc", "trpc"] as const;

const statePaths = new Set([
	join(".forge", "manifest.json"),
	join(".forge", "lock.json"),
]);

function installId(value: unknown): string {
	return typeof value === "object" &&
		value !== null &&
		"definitionId" in value &&
		typeof value.definitionId === "string"
		? value.definitionId
		: "";
}

function canonical(value: unknown, key = ""): unknown {
	if (Array.isArray(value)) {
		const entries = value.map((entry) => canonical(entry));
		return key === "installs"
			? entries.sort((a, b) => installId(a).localeCompare(installId(b)))
			: entries;
	}

	if (typeof value !== "object" || value === null) return value;

	return Object.fromEntries(
		Object.entries(value)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([name, entry]) => [name, canonical(entry, name)]),
	);
}

function canonicalState(content: Buffer): string {
	return JSON.stringify(canonical(JSON.parse(content.toString("utf-8"))));
}

function sameContent(path: string, a: Buffer, b: Buffer) {
	return statePaths.has(path)
		? canonicalState(a) === canonicalState(b)
		: a.equals(b);
}

async function differingPaths(left: string, right: string) {
	const before = await normalizedProject(left);
	const after = await normalizedProject(right);
	return [...new Set([...before.keys(), ...after.keys()])]
		.filter((path) => {
			const a = before.get(path);
			const b = after.get(path);
			return a === undefined || b === undefined || !sameContent(path, a, b);
		})
		.sort();
}

describe("adding an RPC provider later", () => {
	it.each(hosts)(
		"matches a project created with it on $label",
		async (host) => {
			const config = { ...host.config, packageManager: "pnpm" };

			await withScenarioWorkspace(`late-rpc-${host.label}`, async (base) => {
				await seedProject(base, config);

				for (const rpc of providers)
					await withScenarioWorkspace(
						`late-rpc-${host.label}-${rpc}`,
						async (late: ScenarioProject) => {
							await cp(base.projectRoot, late.projectRoot, { recursive: true });
							await addAddon(late.projectRoot, rpc);

							await withScenarioWorkspace(
								`fresh-rpc-${host.label}-${rpc}`,
								async (fresh) => {
									await createProject(fresh, { ...config, rpc });

									expect(
										await differingPaths(fresh.projectRoot, late.projectRoot),
									).toEqual([]);
								},
							);
						},
					);
			});
		},
		180_000,
	);
});
