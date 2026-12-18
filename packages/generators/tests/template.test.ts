import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	nextjsFramework,
	reactRouterFramework,
	tanstackStartFramework,
} from "../src/index";

const TEMPLATE_DIR = join(
	dirname(fileURLToPath(import.meta.url)),
	"..",
	"templates",
);

const ROOT_DIR = join(TEMPLATE_DIR, "..", "..", "..");
const GITHUB_TEMPLATE_DIR = join(TEMPLATE_DIR, "tooling", "github");

const REPOSITORY_SETUP_ACTION = join(
	ROOT_DIR,
	"tooling",
	"github",
	"setup",
	"action.yml",
);

const REPOSITORY_CI_WORKFLOW = join(ROOT_DIR, ".depot", "workflows", "ci.yml");

const readActionPins = (path: string) => {
	const actions: Array<[string, string]> = [];
	for (const match of readFileSync(path, "utf-8").matchAll(
		/^\s*-? *uses:\s+(?<depName>[\w.-]+\/[\w.-]+)@(?<pin>\S+(?:\s+#\s+\S+)?)\s*$/gm,
	)) {
		const depName = match.groups?.depName;
		const pin = match.groups?.pin;
		if (depName && pin) actions.push([depName, pin]);
	}

	return actions;
};

describe("framework source roots", () => {
	it("exposes the expected root for every web framework", () => {
		expect({
			nextjs: nextjsFramework.sourceRoot,
			"tanstack-start": tanstackStartFramework.sourceRoot,
			"react-router": reactRouterFramework.sourceRoot,
		}).toEqual({
			nextjs: "",
			"tanstack-start": "src",
			"react-router": "app",
		});
	});
});

describe("GitHub Actions templates", () => {
	const templateNames = readdirSync(GITHUB_TEMPLATE_DIR).filter((name) =>
		name.endsWith(".yml"),
	);

	it("pins every action to a commit SHA with its release tag", () => {
		for (const templateName of templateNames) {
			const actions = readActionPins(join(GITHUB_TEMPLATE_DIR, templateName));
			for (const [actionName, pin] of actions)
				expect(pin, `${templateName} ${actionName}`).toMatch(
					/^[0-9a-f]{40} # v\d+\.\d+\.\d+$/,
				);
		}
	});

	it("matches the action pins Forge uses itself", () => {
		const repositoryActions = new Map([
			...readActionPins(REPOSITORY_CI_WORKFLOW),
			...readActionPins(REPOSITORY_SETUP_ACTION),
		]);

		const templateActions = new Map([
			["ci.yml", ["actions/checkout"]],
			["deploy.yml", ["actions/checkout"]],
			["ci.adopted.yml", ["actions/checkout"]],
			["setup-action.pnpm.yml", ["pnpm/action-setup", "actions/setup-node"]],
			["setup-action.npm.yml", ["actions/setup-node"]],
			["setup-action.bun.yml", ["oven-sh/setup-bun", "actions/setup-node"]],
			["setup-action.yarn.yml", ["actions/setup-node"]],
		]);

		for (const [templateName, actionNames] of templateActions) {
			const actions = readActionPins(join(GITHUB_TEMPLATE_DIR, templateName));
			for (const actionName of actionNames) {
				const repositoryPin = repositoryActions.get(actionName);
				const pins = actions
					.filter(([name]) => name === actionName)
					.map(([, pin]) => pin);

				expect(repositoryPin, `${actionName} is used by Forge`).toBeDefined();
				expect(pins, `${templateName} uses ${actionName}`).not.toHaveLength(0);

				for (const pin of pins)
					expect(pin, `${templateName} ${actionName}`).toBe(repositoryPin);
			}
		}
	});
});
