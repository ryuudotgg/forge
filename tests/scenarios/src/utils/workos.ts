import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { Schema } from "effect";
import { expect } from "vitest";
import {
	expectInstallBuildAndTypecheck,
	type ScenarioProject,
} from "./harness";
import { bundleText, withGeneratedServer } from "./install-smoke";

const appOrigin = "http://127.0.0.1:47401";
const redirectUri = `${appOrigin}/callback`;
const clientId = "client_forge_smoke";
const cookiePassword = "forge-workos-smoke-cookie-password-for-ci";
const email = "workos@example.com";
const isCodeExchange = Schema.is(
	Schema.Struct({
		client_id: Schema.Literal(clientId),
		grant_type: Schema.Literal("authorization_code"),
		code: Schema.String,
		code_verifier: Schema.String,
	}),
);

function fixtureTokens() {
	const { privateKey, publicKey } = generateKeyPairSync("rsa", {
		modulusLength: 2048,
	});

	const key = {
		...publicKey.export({ format: "jwk" }),
		kid: randomUUID(),
		alg: "RS256",
	};

	const now = Math.floor(Date.now() / 1000);
	const userId = "user_forge_smoke";
	const sessionId = `session_${randomUUID()}`;
	const claims = {
		sub: userId,
		sid: sessionId,
		auth_time: now,
		iat: now,
		exp: now + 3600,
	};

	const input = [{ alg: key.alg, kid: key.kid }, claims]
		.map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
		.join(".");

	const signature = sign("RSA-SHA256", Buffer.from(input), privateKey);
	const accessToken = `${input}.${signature.toString("base64url")}`;
	const refreshToken = randomUUID();

	const timestamp = new Date().toISOString();
	const response = {
		user: {
			object: "user",
			id: userId,
			email,
			email_verified: true,
			created_at: timestamp,
			updated_at: timestamp,
		},
		access_token: accessToken,
		refresh_token: refreshToken,
	};

	return { key, response, sessionId };
}

async function startWorkos() {
	const tokens = fixtureTokens();
	const pendingToken = randomUUID();
	const challenges = new Map<string, string>();
	const secrets: string[] = [
		cookiePassword,
		pendingToken,
		tokens.response.access_token,
		tokens.response.refresh_token,
		tokens.sessionId,
	];

	async function handle(request: IncomingMessage, response: ServerResponse) {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");
		const params = url.searchParams;
		if (
			request.method === "GET" &&
			url.pathname === "/user_management/authorize"
		) {
			const challenge = params.get("code_challenge");
			const state = params.get("state");
			if (
				!state ||
				!challenge ||
				params.get("code_challenge_method") !== "S256" ||
				params.get("client_id") !== clientId ||
				params.get("response_type") !== "code" ||
				params.get("provider") !== "authkit" ||
				params.get("redirect_uri") !== redirectUri
			) {
				response.writeHead(400).end();
				return;
			}

			const code = randomUUID();
			challenges.set(code, challenge);
			secrets.push(code);

			const callback = new URL(redirectUri);
			callback.searchParams.set("state", state);
			callback.searchParams.set("code", code);
			response.writeHead(302, { Location: callback.href }).end();
			return;
		}

		response.setHeader("Content-Type", "application/json");

		if (request.method === "GET" && url.pathname === `/sso/jwks/${clientId}`) {
			response.end(JSON.stringify({ keys: [tokens.key] }));
			return;
		}

		if (
			request.method === "POST" &&
			url.pathname === "/user_management/authenticate"
		) {
			const body: unknown = await json(request);
			if (
				isCodeExchange(body) &&
				!("client_secret" in body) &&
				!request.headers.authorization
			) {
				secrets.push(body.code_verifier);
				const challenge = createHash("sha256")
					.update(body.code_verifier)
					.digest("base64url");

				if (challenge === challenges.get(body.code)) {
					challenges.delete(body.code);
					response.end(JSON.stringify(tokens.response));
					return;
				}
			}

			response.writeHead(400).end(
				JSON.stringify({
					code: "email_verification_required",
					pending_authentication_token: pendingToken,
				}),
			);

			return;
		}

		response.writeHead(404).end();
	}

	const server = createServer((request, response) => {
		handle(request, response).catch(() => response.writeHead(500).end());
	});

	server.listen(0, "127.0.0.1");
	await once(server, "listening");

	const address = server.address();
	if (!address || typeof address === "string")
		throw new Error("Missing WorkOS Fixture Port");

	return {
		origin: `http://127.0.0.1:${address.port}`,
		env: {
			WORKOS_API_HOSTNAME: "127.0.0.1",
			WORKOS_API_PORT: String(address.port),
			WORKOS_API_HTTPS: "false",
			WORKOS_API_KEY: "",
		},
		secrets,
		sessionId: tokens.sessionId,
		close: () => server[Symbol.asyncDispose](),
	};
}

function applicationBrowser() {
	const cookies = new Map<string, string>();
	const documents: string[] = [];
	async function visit(url: URL | string, form?: FormData) {
		const target = new URL(url, appOrigin);
		expect(target.origin).toBe(appOrigin);

		const headers = new Headers({ Accept: "text/html" });
		headers.set(
			"Cookie",
			[...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
		);

		if (form) headers.set("Origin", appOrigin);
		const response = await fetch(target, {
			method: form ? "POST" : "GET",
			body: form,
			headers,
			redirect: "manual",
		});

		for (const line of response.headers.getSetCookie()) {
			const pair = /^([^=]+)=([^;]*)/.exec(line);
			const name = pair?.[1];
			const value = pair?.[2];
			if (name && value) cookies.set(name, value);
			else if (name) cookies.delete(name);
		}

		const body = await response.text();
		if (response.headers.get("content-type")?.includes("text/html"))
			documents.push(body);

		return { response, body };
	}

	return { visit, cookies, documents };
}

function redirectTarget(response: Response) {
	expect([301, 302, 303, 307, 308]).toContain(response.status);
	const location = response.headers.get("location");
	if (!location) throw new Error("Missing Redirect Location");

	return new URL(location, response.url);
}

async function hostedSignIn(
	browser: ReturnType<typeof applicationBrowser>,
	path: string,
	fixtureOrigin: string,
) {
	const first = await browser.visit(path);

	let location = redirectTarget(first.response);
	if (location.origin === appOrigin) {
		const start = await browser.visit(location);
		location = redirectTarget(start.response);
	}

	expect(location.origin).toBe(fixtureOrigin);
	expect(location.pathname).toBe("/user_management/authorize");

	return location;
}

export async function expectWorkosSession(workspace: ScenarioProject) {
	const env = {
		WORKOS_CLIENT_ID: clientId,
		WORKOS_COOKIE_PASSWORD: cookiePassword,
		NEXT_PUBLIC_WORKOS_REDIRECT_URI: redirectUri,
	};

	const installed = await expectInstallBuildAndTypecheck(
		workspace,
		"pnpm",
		undefined,
		env,
	);

	const webRoot = join(workspace.projectRoot, "apps/web");
	const client = await bundleText(join(webRoot, ".next/static"));
	expect(client.length).toBeGreaterThan(0);
	const buildLog = await readFile(
		join(webRoot, ".turbo/turbo-build.log"),
		"utf8",
	);

	const fixture = await startWorkos();
	try {
		await withGeneratedServer(
			workspace.projectRoot,
			{ ...env, ...fixture.env },
			appOrigin,
			async (output) => {
				const browser = applicationBrowser();
				const signIn = await hostedSignIn(browser, "/sign-in", fixture.origin);
				const invalid = redirectTarget(
					await fetch(signIn, { redirect: "manual" }),
				);

				invalid.searchParams.set("code", "unissued-code");
				const refused = await browser.visit(invalid);
				expect(refused.response.status).toBeGreaterThanOrEqual(400);
				expect(browser.cookies.has("wos-session")).toBe(false);

				const hosted = await hostedSignIn(browser, "/account", fixture.origin);
				const callback = redirectTarget(
					await fetch(hosted, { redirect: "manual" }),
				);

				const accepted = await browser.visit(callback);
				const account = redirectTarget(accepted.response);
				expect(account.href).toBe(`${appOrigin}/account`);
				const session = browser.cookies.get("wos-session");
				if (!session) throw new Error("Missing WorkOS Session Cookie");

				const page = await browser.visit(account);
				expect(page.response.status).toBe(200);
				expect(page.body).toContain(email);

				const action =
					/<form\b[^>]*>[\s\S]*?<input\b[^>]* name="(\$ACTION_ID_[^"]+)"[^>]*>[\s\S]*?Sign out[\s\S]*?<\/form>/i.exec(
						page.body,
					)?.[1];

				if (!action) throw new Error("Missing Account Sign Out Form");

				const form = new FormData();
				form.set(action, "");
				const signedOut = await browser.visit(account, form);

				const logout = redirectTarget(signedOut.response);
				expect(logout.origin).toBe(fixture.origin);
				expect(logout.pathname).toBe("/user_management/sessions/logout");
				expect(logout.searchParams.get("session_id")).toBe(fixture.sessionId);

				expect(browser.cookies.has("wos-session")).toBe(false);
				await hostedSignIn(browser, "/account", fixture.origin);

				const surfaces = {
					html: browser.documents.join("\n"),
					callbackError: refused.body,
					client,
					logs: [installed.stdout, installed.stderr, buildLog, output()].join(
						"\n",
					),
				};

				for (const [surface, content] of Object.entries(surfaces))
					for (const secret of [...fixture.secrets, session])
						expect(
							content.includes(secret),
							`WorkOS credential in ${surface}`,
						).toBe(false);
			},
			"nextjs",
		);
	} finally {
		await fixture.close();
	}
}
