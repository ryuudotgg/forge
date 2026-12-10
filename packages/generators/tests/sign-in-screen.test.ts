import { describe, expect, it } from "vitest";
import {
	type AuthMethod,
	authMethods,
	type ForgeConfig,
	type WebFramework,
	webFrameworks,
} from "../src";
import { plannedProject } from "./planner-harness";

const layouts: {
	readonly [Framework in WebFramework]: {
		readonly backend: "self" | "hono";
		readonly route: string;
		readonly components: string;
		readonly renders: string;
	};
} = {
	nextjs: {
		backend: "self",
		route: "apps/web/app/sign-in/page.tsx",
		components: "apps/web/components/auth",
		renders: "return <SignIn />;",
	},
	"react-router": {
		backend: "self",
		route: "apps/web/app/routes/sign-in.tsx",
		components: "apps/web/app/components/auth",
		renders: "return <SignIn />;",
	},
	"tanstack-router": {
		backend: "hono",
		route: "apps/web/src/routes/sign-in.tsx",
		components: "apps/web/src/components/auth",
		renders: 'createFileRoute("/sign-in")({ component: Page })',
	},
	"tanstack-start": {
		backend: "self",
		route: "apps/web/src/routes/sign-in.tsx",
		components: "apps/web/src/components/auth",
		renders: 'createFileRoute("/sign-in")({ component: Page })',
	},
};

const evidence: { readonly [Method in AuthMethod]: ReadonlyArray<string> } = {
	"email-password": [
		"<EmailPasswordSignIn onSignedIn={refresh} />",
		'type="password"',
		"authClient.signIn.email(",
		"authClient.signUp.email(",
	],
	"email-otp": [
		"<EmailOtpSignIn onSignedIn={refresh} />",
		'autoComplete="one-time-code"',
		"authClient.emailOtp.sendVerificationOtp(",
		"authClient.signIn.emailOtp(",
	],
	"magic-link": [
		"<MagicLinkSignIn />",
		"Email me a sign in link",
		"authClient.signIn.magicLink(",
	],
	passkey: [
		"<PasskeySignIn onSignedIn={refresh} />",
		"Sign in with a passkey",
		"authClient.signIn.passkey(",
		"authClient.passkey.addPasskey(",
	],
	google: ["<GoogleSignIn />", "Continue with Google", 'provider: "google"'],
	apple: ["<AppleSignIn />", "Continue with Apple", 'provider: "apple"'],
};

function configFor(
	web: WebFramework,
	authMethods?: ReadonlyArray<AuthMethod>,
	style?: "tailwind",
): ForgeConfig {
	return {
		slug: "acme",
		platforms: ["web"],
		web,
		backend: layouts[web].backend,
		authentication: "better-auth",
		...(authMethods === undefined ? {} : { authMethods: [...authMethods] }),
		emailProvider: "resend",
		orm: "drizzle",
		database: "sqlite",
		...(style === undefined ? {} : { style }),
	};
}

function writeOf(
	plan: Awaited<ReturnType<typeof plannedProject>>,
	path: string,
) {
	const write = plan.writes.find((candidate) => candidate.path === path);
	if (write === undefined) throw new Error(`Missing Planned Write: ${path}`);
	return write;
}

const methodSets: ReadonlyArray<ReadonlyArray<AuthMethod>> = [
	["email-password"],
	["email-otp"],
	["magic-link"],
	["passkey", "email-password"],
	["google"],
	["apple"],
	["passkey", "email-otp"],
	authMethods.ids,
];

describe("sign in screen", () => {
	it.each(webFrameworks.ids)(
		"serves a managed /sign-in route on a %s primary",
		async (web) => {
			const plan = await plannedProject(configFor(web));
			const route = writeOf(plan, layouts[web].route);

			expect(route.update).toBeUndefined();
			expect(route.group).toBeUndefined();
			expect(route.content).toContain(
				`import { SignIn } from "${web === "nextjs" ? "../.." : ".."}/components/auth/sign-in";`,
			);

			expect(route.content).toContain(layouts[web].renders);
			expect(route.content).not.toMatch(/__[A-Z_]+__/);
		},
	);

	it.each(
		webFrameworks.ids.flatMap((web) =>
			methodSets.map((methods) => ({ web, methods: methods.join(", ") })),
		),
	)(
		"holds a control for each of $methods and no other on $web",
		async ({ web, methods }) => {
			const chosen = authMethods.ids.filter((method) =>
				methods.split(", ").includes(method),
			);

			const plan = await plannedProject(configFor(web, chosen));
			const { components } = layouts[web];
			const screen = plan.writes.filter((write) =>
				write.path.startsWith(`${components}/`),
			);

			expect(screen.map((write) => write.path).sort()).toEqual(
				["controls", "sign-in", "signed-in", ...chosen]
					.map((file) => `${components}/${file}.tsx`)
					.sort(),
			);

			const content = screen.map((write) => write.content).join("\n");
			const app = plan.writes
				.filter((write) => write.path.startsWith("apps/web/"))
				.map((write) => write.content)
				.join("\n");

			for (const method of authMethods.ids)
				for (const fragment of evidence[method])
					if (chosen.includes(method))
						expect(content, `${method}: ${fragment}`).toContain(fragment);
					else expect(app, `${method}: ${fragment}`).not.toContain(fragment);

			for (const form of content.match(/<form\b[^>]*>/g) ?? [])
				expect(form).toMatch(/\smethod="post"[\s>]/);

			for (const write of screen)
				expect(write.content, write.path).not.toMatch(/__[A-Z_]+__/);
		},
	);

	it("shows the signed in email with a sign out control", async () => {
		const plan = await plannedProject(configFor("tanstack-router"));
		const { components } = layouts["tanstack-router"];

		expect(writeOf(plan, `${components}/sign-in.tsx`).content).toContain(
			"<SignedIn email={session.email} onSignedOut={refresh} />",
		);

		const signedIn = writeOf(plan, `${components}/signed-in.tsx`).content;
		expect(signedIn).toContain("Signed in as {email}.");
		expect(signedIn).toContain("authClient.signOut()");
		expect(signedIn).toContain("Sign out");
	});

	it("keeps the screen files in one starter group", async () => {
		const plan = await plannedProject(configFor("nextjs", authMethods.ids));
		const screen = plan.writes.filter((write) =>
			write.path.startsWith(`${layouts.nextjs.components}/`),
		);

		const key = screen[0]?.group?.key;
		expect(key).toMatch(/^group:\["module:[^"]+","better-auth","sign-in"\]$/);

		for (const write of screen)
			expect(write, write.path).toMatchObject({
				update: "starter",
				group: { key, companion: false },
			});
	});

	it("builds the controls from the UI package only when one exists", async () => {
		const controls = `${layouts.nextjs.components}/controls.tsx`;
		const styled = await plannedProject(
			configFor("nextjs", authMethods.ids, "tailwind"),
		);

		expect(writeOf(styled, controls).content).toContain(
			'export { Button } from "@acme/ui/button";',
		);

		expect(writeOf(styled, controls).content).toContain(
			'export { Input } from "@acme/ui/input";',
		);

		expect(writeOf(styled, controls).content).toContain(
			'export { Label } from "@acme/ui/label";',
		);

		const plain = await plannedProject(configFor("nextjs", authMethods.ids));
		const unstyled = plain.writes.filter((write) =>
			write.path.startsWith("apps/web/"),
		);

		expect(writeOf(plain, controls).content).toContain("<button");

		for (const write of unstyled) {
			expect(write.content, write.path).not.toContain("@acme/ui");
			expect(write.content, write.path).not.toContain("muted-foreground");
		}
	});

	it("asks for the second factor only with the two-factor plugin", async () => {
		const { components } = layouts.nextjs;
		const withTwoFactor = await plannedProject({
			...configFor("nextjs", ["email-password"]),
			authPlugins: ["two-factor"],
		});

		expect(
			writeOf(withTwoFactor, `${components}/email-password.tsx`).content,
		).toContain(
			'else if (data && "twoFactorRedirect" in data) setChallenged(true);',
		);

		expect(
			writeOf(withTwoFactor, `${components}/two-factor.tsx`),
		).toMatchObject({ update: "starter" });

		expect(
			writeOf(withTwoFactor, `${components}/two-factor.tsx`).content,
		).toContain("authClient.twoFactor.verifyTotp({ code })");

		const withoutTwoFactor = await plannedProject(
			configFor("nextjs", ["email-password"]),
		);

		expect(
			writeOf(withoutTwoFactor, `${components}/email-password.tsx`).content,
		).not.toContain("twoFactor");

		expect(
			withoutTwoFactor.writes.some((write) =>
				write.path.endsWith("two-factor.tsx"),
			),
		).toBe(false);
	});

	it("depends on the auth package from a standalone primary", async () => {
		const plan = await plannedProject(configFor("tanstack-router"));

		expect(writeOf(plan, "apps/web/package.json").content).toContain(
			'"@acme/auth": "workspace:*"',
		);
	});

	it("writes no sign in screen without Better Auth", async () => {
		const plan = await plannedProject({
			slug: "acme",
			platforms: ["web"],
			web: "nextjs",
		});

		expect(
			plan.writes.filter((write) => write.path.includes("sign-in")),
		).toEqual([]);
	});
});
