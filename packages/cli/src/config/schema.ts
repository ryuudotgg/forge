import { formatSchemaError } from "@ryuugg/core";
import {
	authenticationProviders,
	authPasskeyIssue,
	authPluginRequirementMessage,
	backendIssue,
	createConfigSchema,
	createFields,
	databaseProviderIdsFor,
	databaseProviders,
	databases,
	optionalAddonIssue,
	orms,
	platforms,
	twoFactorSkippedMessage,
	twoFactorSkippingMethods,
	unmetAuthPluginRequirements,
	webAppNamesIssue,
	webAppPortIssue,
	workosIssue,
} from "@ryuugg/generators";
import { Result, Schema, Struct } from "effect";
import { unsupportedMessage } from "../utils/choices";
import { listOr } from "../utils/list";

const fields = createConfigSchema.fields;

const authPluginConfigSchema = Schema.Struct(
	Struct.pick(fields, [
		"authentication",
		"authMethods",
		"authPlugins",
		"backend",
		"web",
		"mobile",
	]),
);

const webAppsConfigSchema = Schema.Struct(
	Struct.pick(fields, ["web", "webName", "webApps"]),
);

const checkedConfigSchema = Schema.Struct(
	Struct.pick(fields, [
		"authentication",
		"authMethods",
		"authPlugins",
		"backend",
		"desktop",
		"emailProvider",
		"mobile",
		"platforms",
		"web",
		"webName",
		"webApps",
	]),
);

export function invalidConfigMessage(
	error: Schema.SchemaError,
	config: Record<string, unknown>,
) {
	const issues = formatSchemaError(error, config)
		.map((issue) =>
			issue.path.length > 0
				? `  ${issue.path.join(".")}: ${issue.message}`
				: `  ${issue.message}`,
		)
		.join("\n");

	return `Invalid Configuration:\n${issues}`;
}

const webAppConfigShape = Schema.Struct({
	web: Schema.optional(Schema.String),
	webName: Schema.optional(Schema.String),
	webApps: Schema.optional(
		Schema.Array(
			Schema.Struct({ name: Schema.String, framework: Schema.String }),
		),
	),
});

export function webAppConfigShapeIssue(
	config: Record<string, unknown>,
): string | undefined {
	return Schema.is(webAppConfigShape)(config)
		? undefined
		: malformedConfigIssue(config);
}

export function malformedConfigIssue(
	config: Record<string, unknown>,
): string | undefined {
	const result = Schema.decodeUnknownResult(checkedConfigSchema)(config);
	if (Result.isFailure(result))
		return invalidConfigMessage(result.failure, config);
}

export function droppedValueIssue(
	data: Record<string, unknown>,
): string | undefined {
	if (
		Schema.is(createFields.database.schema)(data.database) &&
		Schema.is(createFields.databaseProvider.schema)(data.databaseProvider)
	) {
		const providers = databaseProviderIdsFor(data.database);
		if (!providers.includes(data.databaseProvider))
			return `${databaseProviders.label(data.databaseProvider)} doesn't host ${databases.label(data.database)}, so pick ${listOr.format(providers.map((provider) => databaseProviders.label(provider)))}.`;
	}

	if (
		data.catalogs !== undefined &&
		data.packageManager !== undefined &&
		data.packageManager !== "pnpm"
	)
		return "pnpm Catalogs need pnpm.";

	if (data.desktop !== undefined && !platforms.available("desktop"))
		return unsupportedMessage(platforms, ["desktop"]);

	if (Array.isArray(data.platforms))
		for (const platform of platforms.ids)
			if (data[platform] !== undefined && !data.platforms.includes(platform))
				return `A ${platform} framework needs the ${platforms.label(platform)} platform.`;
}

export function withFrameworkPlatforms(
	config: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const selected = config.platforms;
	if (!Array.isArray(selected)) return config;

	const missing = platforms.ids.filter(
		(platform) =>
			config[platform] !== undefined && !selected.includes(platform),
	);

	return missing.length === 0
		? config
		: { ...config, platforms: [...selected, ...missing] };
}

export function uiLibraryIssue(
	data: Record<string, unknown>,
): string | undefined {
	if (data.uiLibrary === undefined) return undefined;
	if (
		data.web === undefined &&
		Array.isArray(data.platforms) &&
		!data.platforms.includes("web")
	)
		return "A UI library needs a web framework.";

	if (data.style === undefined)
		return "A UI library needs a styling framework.";
}

export function configIssue(data: Record<string, unknown>): string | undefined {
	if (data.webName !== undefined && data.web === undefined)
		return "A web app name needs a web framework.";

	if (data.databaseProvider !== undefined && data.database === undefined)
		return "A database provider needs a database.";

	const droppedIssue = droppedValueIssue(data);
	if (droppedIssue !== undefined) return droppedIssue;

	if (
		Schema.is(createConfigSchema)(data) &&
		data.web !== undefined &&
		data.backend !== undefined
	)
		for (const addon of data.addons ?? []) {
			const issue = optionalAddonIssue(addon, data);
			if (issue !== undefined) return issue;
		}

	if (Schema.is(webAppsConfigSchema)(data)) {
		if (data.web === undefined && (data.webApps?.length ?? 0) !== 0)
			return "Secondary web apps need a web framework.";

		const nameIssue = webAppNamesIssue(data);
		if (nameIssue !== undefined) return nameIssue;

		const portIssue = webAppPortIssue(data);
		if (portIssue !== undefined) return portIssue;
	}

	if (data.authentication === "workos" && Schema.is(createConfigSchema)(data)) {
		const issue = workosIssue(data);
		if (issue !== undefined) return issue;
	}

	if (data.authMethods !== undefined && data.authentication !== "better-auth")
		return "Authentication methods need Better Auth.";

	if (data.authPlugins !== undefined && data.authentication !== "better-auth")
		return "Authentication plugins need Better Auth.";

	if (
		Array.isArray(data.authMethods) &&
		(data.authMethods.includes("email-otp") ||
			data.authMethods.includes("magic-link")) &&
		data.emailProvider === undefined
	)
		return "Email OTP and magic link need an email provider.";

	if (Schema.is(authPluginConfigSchema)(data)) {
		const missing = unmetAuthPluginRequirements(data);
		if (missing.length !== 0) return authPluginRequirementMessage(missing);

		const skipping = twoFactorSkippingMethods(data);
		if (skipping.length !== 0) return twoFactorSkippedMessage(skipping);
	}

	if (Schema.is(createConfigSchema)(data)) {
		const issue = backendIssue(data);
		if (issue !== undefined) return issue;
	}

	const platforms = Array.isArray(data.platforms) ? data.platforms : undefined;
	if (platforms?.includes("web") && !data.web)
		return "A web framework wasn't selected.";

	if (platforms?.includes("desktop") && !data.desktop)
		return "A desktop framework wasn't selected.";

	if (platforms?.includes("mobile") && !data.mobile)
		return "A mobile framework wasn't selected.";

	if (Schema.is(authPluginConfigSchema)(data)) {
		const passkeyIssue = authPasskeyIssue(data);
		if (passkeyIssue !== undefined) return passkeyIssue;
	}
}

export function ormIssue(config: Record<string, unknown>): string | undefined {
	if (
		authenticationProviders.normalize(config.authentication) ===
			"better-auth" &&
		!orms.normalize(config.orm)
	)
		return "You need to add an ORM before you can use Better Auth.";
}

export const configSchema = createConfigSchema.check(
	Schema.makeFilter((config) => configIssue(config) ?? uiLibraryIssue(config)),
);
