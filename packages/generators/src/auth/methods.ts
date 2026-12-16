import { type AuthMethod, authMethods, type ForgeConfig } from "../config";
import { standaloneApiOrigin } from "../origins";
import { backendSupport } from "../registry/backend-support";

function isAuthMethodList(value: unknown): value is ReadonlyArray<AuthMethod> {
	if (!Array.isArray(value) || value.length === 0) return false;

	const methods: ReadonlyArray<unknown> = value;
	for (const method of methods)
		if (!authMethods.ids.some((id) => id === method)) return false;

	return true;
}

export function resolveAuthMethods(
	config: ForgeConfig,
): ReadonlyArray<AuthMethod> {
	if (config.authMethods !== undefined) {
		if (!isAuthMethodList(config.authMethods))
			throw new Error(
				`Invalid Auth Methods: ${JSON.stringify(config.authMethods)}`,
			);

		return config.authMethods;
	}

	const support = backendSupport(config);
	if (support) return support.authMethods;

	return standaloneApiOrigin(config) !== undefined || config.mobile === "expo"
		? ["email-password", "google", "apple"]
		: ["google", "apple"];
}

export function authUsesPassword(config: ForgeConfig): boolean {
	return resolveAuthMethods(config).includes("email-password");
}

export function authUsesPasskey(config: ForgeConfig): boolean {
	return (
		config.authentication === "better-auth" &&
		resolveAuthMethods(config).includes("passkey")
	);
}

export function authPasskeyIssue(config: ForgeConfig): string | undefined {
	if (!config.authMethods?.includes("passkey")) return undefined;

	if (!config.authMethods.some((method) => method !== "passkey"))
		return "Passkeys need another sign-in method to create accounts.";

	if (config.web === undefined) return "Passkeys need a web app.";

	return undefined;
}

export function authEmailMethods(
	config: ForgeConfig,
): ReadonlyArray<AuthMethod> {
	if (config.authentication !== "better-auth") return [];

	return resolveAuthMethods(config).filter(
		(method) => method === "email-otp" || method === "magic-link",
	);
}

export function authUsesEmail(config: ForgeConfig): boolean {
	return authEmailMethods(config).length > 0;
}

const socialProviders = [
	{ id: "google", envStem: "AUTH_GOOGLE" },
	{ id: "apple", envStem: "AUTH_APPLE" },
] as const satisfies ReadonlyArray<{
	readonly id: AuthMethod;
	readonly envStem: string;
}>;

export function authSocialProviders(config: ForgeConfig) {
	const methods = resolveAuthMethods(config);
	return socialProviders.filter(({ id }) => methods.includes(id));
}
