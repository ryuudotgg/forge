import {
	defineAddon,
	ensuredModuleTarget,
	ensurePackageModule,
	leafTextFile,
	projectTarget,
	starterGroup,
	surfaceDependencies,
	surfaceJson,
	surfaceLines,
	surfaceScripts,
} from "@ryuugg/core";
import { resolveAuthMethods } from "../auth/methods";
import { resolveAuthPlugins } from "../auth/plugins";
import type { EmailProvider, ForgeConfig } from "../config";
import { deps } from "../deps";
import { emailPreviewPort } from "../origins";
import { catalogued } from "../registry/types";
import { envSchema, type RequiredEnv } from "../required-env";
import type { ResolvedForgeConfig } from "../resolved-config";
import { templates } from "../template";
import vitest from "../tooling/vitest";
import { catalogRef, typesNodeRef } from "../versions";
import { emailRecipes } from "./templates";

const providers: Record<
	EmailProvider,
	{
		dependency: { name: string; version: string; catalog: string };
		keyVar: string;
		mock: ReadonlyArray<string>;
	}
> = {
	resend: {
		dependency: deps.resend,
		keyVar: "RESEND_API_KEY",
		mock: [
			'vi.mock("resend", () => ({',
			"  Resend: class {",
			"    emails = {",
			"      send: async (payload: { html: string; text: string }) => {",
			"        sent.push(payload);",
			"        return { error: null };",
			"      },",
			"    };",
			"  },",
			"}));",
		],
	},
	postmark: {
		dependency: deps.postmark,
		keyVar: "POSTMARK_SERVER_TOKEN",
		mock: [
			'vi.mock("postmark", () => ({',
			"  ServerClient: class {",
			"    sendEmail = async (payload: { HtmlBody: string; TextBody: string }) => {",
			"      sent.push({ html: payload.HtmlBody, text: payload.TextBody });",
			"    };",
			"  },",
			"}));",
		],
	},
	smtp: {
		dependency: deps.nodemailer,
		keyVar: "SMTP_URL",
		mock: [
			'vi.mock("nodemailer", () => ({',
			"  createTransport: () => ({",
			"    sendMail: async (payload: { html: string; text: string }) => {",
			"      sent.push(payload);",
			"    },",
			"  }),",
			"}));",
		],
	},
};

export function emailFields(
	provider: EmailProvider,
): readonly [RequiredEnv, RequiredEnv] {
	return [
		{ name: "EMAIL_FROM", format: "trimmed" },
		{ name: providers[provider].keyVar, format: "trimmed" },
	];
}

const messageTemplates = [
	{
		name: "invitation",
		file: "invitation",
		props: [
			"email: string;",
			"inviterName: string;",
			"inviterEmail: string;",
			"organizationName: string;",
			"invitationId: string;",
			"url?: string;",
		],
		sample: [
			'      email: "invitee@example.com",',
			'      inviterName: "Ada",',
			'      inviterEmail: "ada@example.com",',
			'      organizationName: "Lumen Works",',
			'      invitationId: "inv_123",',
			'      url: "https://app.example.com/accept-invitation/inv_123",',
		],
		expected: "https://app.example.com/accept-invitation/inv_123",
		enabled: (config: ForgeConfig) =>
			resolveAuthPlugins(config).includes("organization"),
	},
	{
		name: "magicLink",
		file: "magic-link",
		props: ["url: string;"],
		sample: [
			'      url: "https://app.example.com/api/auth/magic-link/verify?token=abc",',
		],
		expected: "https://app.example.com/api/auth/magic-link/verify?token=abc",
		enabled: (config: ForgeConfig) =>
			resolveAuthMethods(config).includes("magic-link"),
	},
	{
		name: "verificationCode",
		file: "verification-code",
		props: ["code: string;", "type: string;", "expiresInMinutes: number;"],
		sample: [
			'      code: "123456",',
			'      type: "forget-password",',
			"      expiresInMinutes: 5,",
		],
		expected: "123456",
		enabled: (config: ForgeConfig) =>
			resolveAuthMethods(config).includes("email-otp"),
	},
] as const;

export function emailTemplates(config: ForgeConfig) {
	if (config.authentication !== "better-auth") return [];
	return messageTemplates.filter((template) => template.enabled(config));
}

function messagesSource(config: ForgeConfig): string {
	const messages = emailTemplates(config);
	const imports = messages.map(
		(template) =>
			`import * as ${template.name} from "./templates/${template.file}";\n`,
	);

	const entries = ["...customTemplates", ...messages.map(({ name }) => name)];
	const props = messages.flatMap((template) => [
		`  ${template.name}: {`,
		...template.props.map((line) => `    ${line}`),
		"  };",
	]);

	return templates.render(emailRecipes["packages/email/src/messages.ts"], {
		IMPORTS: imports.join(""),
		MODULES: `{\n${entries.map((entry) => `  ${entry},`).join("\n")}\n}`,
		PROPS:
			props.length === 0 ? "Record<never, never>" : `{\n${props.join("\n")}\n}`,
	});
}

function testSource(config: ForgeConfig, provider: EmailProvider): string {
	const cases = emailTemplates(config).flatMap((template) => [
		"  {",
		"    message: {",
		'      to: "reader@example.com",',
		`      template: "${template.name}",`,
		"      props: {",
		...template.sample.map((line) => `  ${line}`),
		"      },",
		"    },",
		`    expected: "${template.expected}",`,
		"  },",
	]);

	return templates.render(emailRecipes["packages/email/src/index.test.ts"], {
		MOCK: providers[provider].mock.join("\n"),
		KEY: providers[provider].keyVar,
		CASES: cases.join("\n"),
	});
}

const email = defineAddon<ResolvedForgeConfig, "email">({
	id: "email",
	name: "Email",
	version: "0.1.0",
	category: "workspace",
	exclusive: true,
	dependencies: [{ id: "typescript", type: "addon" }],
	targetMode: "single",
	when: (config) => config.emailProvider !== undefined,
	contribute: ({ commandVersions, config }) => {
		if (config.emailProvider === undefined) return [];

		const slug = config.slug;
		const provider = providers[config.emailProvider];
		const [sender, credential] = emailFields(config.emailProvider);
		const lines = [sender, credential].map(({ name }) => `${name}=""`);
		return [
			ensurePackageModule("email", "packages/email", {
				packageType: "library",
				template: { id: "email", version: 1 },
				capabilities: ["email"],
				slots: {},
			}),
			surfaceJson(ensuredModuleTarget("email"), "packageJson", {
				name: `@${slug}/email`,
				private: true,
				type: "module",
				exports: { ".": "./src/index.ts", "./env": "./env.ts" },
				scripts: { typecheck: "tsc --noEmit" },
			}),
			surfaceJson(ensuredModuleTarget("email"), "tsconfig", {
				extends: `@${slug}/tsconfig/base.json`,
				compilerOptions: {
					types: ["node"],
					paths: { [`@${slug}/email/*`]: ["./src/*"] },
				},
				include: ["./src", "./*.ts"],
				exclude: ["node_modules"],
			}),
			surfaceDependencies(ensuredModuleTarget("email"), "packageJson", [
				{ ...provider.dependency, type: "dependencies" },
				{ ...deps.reactEmail, type: "dependencies" },
				{ ...catalogRef("react", config), type: "dependencies" },
				{ ...catalogRef("reactDom", config), type: "dependencies" },
				{ ...deps.t3OssEnvCore, type: "dependencies" },
				{ ...deps.zod, type: "dependencies" },
				{
					name: `@${slug}/tsconfig`,
					version: "workspace:*",
					type: "devDependencies",
				},
				{ ...typesNodeRef(commandVersions), type: "devDependencies" },
				{ ...deps.typesReact, type: "devDependencies" },
				{ ...deps.typescript, type: "devDependencies" },
			]),
			leafTextFile(
				ensuredModuleTarget("email"),
				"env.ts",
				templates.render(emailRecipes["packages/email/env.ts"], {
					KEY: credential.name,
					SENDER: sender.name,
					KEY_SCHEMA: envSchema(credential),
					SENDER_SCHEMA: envSchema(sender),
				}),
			),
			leafTextFile(
				ensuredModuleTarget("email"),
				"src/index.ts",
				templates.render(
					emailRecipes[`packages/email/src/index.${config.emailProvider}.ts`],
					{},
				),
			),
			leafTextFile(
				ensuredModuleTarget("email"),
				"src/messages.ts",
				messagesSource(config),
			),
			leafTextFile(
				ensuredModuleTarget("email"),
				"src/custom.ts",
				templates.render(emailRecipes["packages/email/src/custom.ts"], {}),
				{ update: "write-once" },
			),
			...starterGroup("email-design", {
				members: [
					leafTextFile(
						ensuredModuleTarget("email"),
						"src/layout.tsx",
						templates.render(emailRecipes["packages/email/src/layout.tsx"], {}),
					),
					...emailTemplates(config).map((template) =>
						leafTextFile(
							ensuredModuleTarget("email"),
							`src/templates/${template.file}.tsx`,
							templates.render(
								emailRecipes[
									`packages/email/src/templates/${template.file}.tsx`
								],
								{},
							),
						),
					),
				],
				companions:
					vitest.when(config) &&
					emailTemplates(config).some(
						(template) => template.name === "verificationCode",
					)
						? [
								leafTextFile(
									ensuredModuleTarget("email"),
									"src/verification-code.test.ts",
									templates.render(
										emailRecipes[
											"packages/email/src/verification-code.test.ts"
										],
										{},
									),
								),
							]
						: [],
			}),
			...(emailTemplates(config).length > 0
				? [
						surfaceDependencies(ensuredModuleTarget("email"), "packageJson", [
							{ ...deps.reactEmailUi, type: "devDependencies" },
						]),
						surfaceScripts(ensuredModuleTarget("email"), "packageJson", {
							dev: `email dev --dir src/templates --port ${emailPreviewPort}`,
						}),
					]
				: []),
			...(vitest.when(config) && emailTemplates(config).length > 0
				? [
						surfaceDependencies(ensuredModuleTarget("email"), "packageJson", [
							{ ...deps.vitest, type: "devDependencies" },
						]),
						surfaceScripts(ensuredModuleTarget("email"), "packageJson", {
							test: "vitest run",
						}),
						leafTextFile(
							ensuredModuleTarget("email"),
							"src/index.test.ts",
							testSource(config, config.emailProvider),
						),
					]
				: []),
			surfaceLines(projectTarget(), "rootEnv", lines, { section: "Email" }),
			surfaceLines(projectTarget(), "rootEnvExample", lines, {
				section: "Email",
			}),
		];
	},
});

export default catalogued(email, {
	hidden: true,
	description:
		"Creates a workspace package for sending email with your chosen provider.",
	keywords: ["email", "resend", "postmark", "smtp"],
	summary: "Send email from a workspace package.",
});
