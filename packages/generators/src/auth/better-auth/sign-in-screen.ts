import {
	type Dependency,
	ensuredModuleTarget,
	type FrameworkDefinition,
	leafTextFile,
	starterGroup,
	surfaceDependencies,
} from "@ryuugg/core";
import type { ForgeConfig } from "../../config";
import { type AuthMethod, authMethods, type WebFramework } from "../../config";
import { nextjsFramework } from "../../frameworks/nextjs";
import { reactRouterFramework } from "../../frameworks/react-router";
import { tanstackRouterFramework } from "../../frameworks/tanstack-router";
import { tanstackStartFramework } from "../../frameworks/tanstack-start";
import { standaloneApiOrigin } from "../../origins";
import type { ResolvedForgeConfig } from "../../resolved-config";
import { interpolate, readTemplate, replaceAnchor } from "../../template";
import { hasUiPackage } from "../../ui/web";
import { primaryWebAppName } from "../../web-apps";
import { resolveAuthMethods } from "../methods";
import { resolveAuthPlugins } from "../plugins";

interface SignInMethodView {
	readonly component: string;
	readonly placement: "email" | "alternative";
	readonly completes: "in-page" | "redirect";
	readonly signedInAction?: string;
}

const signInMethodViews: {
	readonly [Method in AuthMethod]: SignInMethodView;
} = {
	"email-password": {
		component: "EmailPasswordSignIn",
		placement: "email",
		completes: "in-page",
	},
	"email-otp": {
		component: "EmailOtpSignIn",
		placement: "email",
		completes: "in-page",
	},
	"magic-link": {
		component: "MagicLinkSignIn",
		placement: "email",
		completes: "redirect",
	},
	passkey: {
		component: "PasskeySignIn",
		placement: "alternative",
		completes: "in-page",
		signedInAction: "AddPasskey",
	},
	google: {
		component: "GoogleSignIn",
		placement: "alternative",
		completes: "redirect",
	},
	apple: {
		component: "AppleSignIn",
		placement: "alternative",
		completes: "redirect",
	},
};

const signInFrameworks: {
	readonly [Framework in WebFramework]: {
		readonly definition: FrameworkDefinition;
		readonly route: string;
		readonly routeTemplate: string;
	};
} = {
	nextjs: {
		definition: nextjsFramework,
		route: "app/sign-in/page.tsx",
		routeTemplate: "nextjs",
	},
	"react-router": {
		definition: reactRouterFramework,
		route: "app/routes/sign-in.tsx",
		routeTemplate: "react-router",
	},
	"tanstack-router": {
		definition: tanstackRouterFramework,
		route: "src/routes/sign-in.tsx",
		routeTemplate: "tanstack",
	},
	"tanstack-start": {
		definition: tanstackStartFramework,
		route: "src/routes/sign-in.tsx",
		routeTemplate: "tanstack",
	},
};

function signInMethods(config: ForgeConfig): ReadonlyArray<AuthMethod> {
	const chosen = resolveAuthMethods(config);
	return authMethods.ids.filter((method) => chosen.includes(method));
}

function methodElement(method: AuthMethod): string {
	const view = signInMethodViews[method];
	return view.completes === "in-page"
		? `<${view.component} onSignedIn={refresh} />`
		: `<${view.component} />`;
}

function methodLines(methods: ReadonlyArray<AuthMethod>) {
	const email = methods.filter(
		(method) => signInMethodViews[method].placement === "email",
	);

	const alternative = methods.filter(
		(method) => signInMethodViews[method].placement === "alternative",
	);

	const emailLines = email.flatMap((method, index) =>
		index === 0
			? [methodElement(method)]
			: ["<Separator />", methodElement(method)],
	);

	const alternativeLines =
		alternative.length > 1
			? [
					'<div className="grid gap-2">',
					...alternative.map((method) => `  ${methodElement(method)}`),
					"</div>",
				]
			: alternative.map(methodElement);

	return [
		...emailLines,
		...(email.length > 0 && alternative.length > 0 ? ["<Separator />"] : []),
		...alternativeLines,
	];
}

function shellImports(
	methods: ReadonlyArray<AuthMethod>,
	lines: ReadonlyArray<string>,
) {
	const imports = [
		...(lines.includes("<Separator />")
			? [{ module: "./controls", names: ["Separator"] }]
			: []),
		...methods.map((method) => {
			const view = signInMethodViews[method];
			return {
				module: `./${method}`,
				names: [
					view.component,
					...(view.signedInAction === undefined ? [] : [view.signedInAction]),
				].sort(),
			};
		}),
		{ module: "./signed-in", names: ["SignedIn"] },
	].sort((left, right) => left.module.localeCompare(right.module));

	return imports
		.map(
			({ module, names }) =>
				`import { ${names.join(", ")} } from "${module}";\n`,
		)
		.join("");
}

function renderShell(
	config: ResolvedForgeConfig,
	methods: ReadonlyArray<AuthMethod>,
) {
	const lines = methodLines(methods);
	const signedInActions = methods.flatMap((method) => {
		const action = signInMethodViews[method].signedInAction;
		return action === undefined ? [] : [`<${action} />`];
	});

	return interpolate(readTemplate("auth/better-auth/web/sign-in/sign-in.tsx"), {
		SLUG: config.slug,
		"__IMPORTS__\n": `${shellImports(methods, lines)}\n`,
		__SIGNED_IN__: signedInActions.map((line) => `        ${line}\n`).join(""),
		__METHODS__: lines.map((line) => `      ${line}\n`).join(""),
	});
}

function signInTemplate(config: ResolvedForgeConfig, file: string) {
	return interpolate(readTemplate(`auth/better-auth/web/sign-in/${file}`), {
		SLUG: config.slug,
	});
}

function emailPasswordTemplate(
	config: ResolvedForgeConfig,
	twoFactor: boolean,
) {
	const template = signInTemplate(config, "email-password.tsx");
	const source = twoFactor
		? replaceAnchor(template, "const { error } =", "const { data, error } =")
		: template;

	return interpolate(source, {
		"__TWO_FACTOR_IMPORT__\n": twoFactor
			? 'import { TwoFactorStep } from "./two-factor";\n'
			: "",
		"__TWO_FACTOR_STATE__\n": twoFactor
			? "  const [challenged, setChallenged] = useState(false);\n"
			: "",
		"__TWO_FACTOR_BRANCH__\n": twoFactor
			? '      else if (data && "twoFactorRedirect" in data) setChallenged(true);\n'
			: "",
		"__TWO_FACTOR_STEP__\n": twoFactor
			? "  if (challenged) return <TwoFactorStep onSignedIn={onSignedIn} />;\n\n"
			: "",
	});
}

function webAuthDependency(config: ResolvedForgeConfig) {
	if (standaloneApiOrigin(config) === undefined) return [];

	const dependency: Dependency = {
		name: `@${config.slug}/auth`,
		version: "workspace:*",
		type: "dependencies",
	};

	return [
		surfaceDependencies(
			ensuredModuleTarget(primaryWebAppName(config)),
			"packageJson",
			[dependency],
		),
	];
}

export function signInScreenContributions(config: ResolvedForgeConfig) {
	if (config.web === undefined) return [];

	const layout = signInFrameworks[config.web];
	const sourceRoot = layout.definition.sourceRoot;
	const components =
		sourceRoot === "" ? "components/auth" : `${sourceRoot}/components/auth`;

	const target = ensuredModuleTarget(primaryWebAppName(config));
	const methods = signInMethods(config);
	const twoFactor =
		methods.includes("email-password") &&
		resolveAuthPlugins(config).includes("two-factor");

	const component = (file: string, content: string) =>
		leafTextFile(target, `${components}/${file}`, content);

	return [
		leafTextFile(
			target,
			layout.route,
			readTemplate(
				`auth/better-auth/web/sign-in/routes/${layout.routeTemplate}.tsx`,
			),
		),
		...starterGroup("sign-in", {
			members: [
				component("sign-in.tsx", renderShell(config, methods)),
				component("signed-in.tsx", signInTemplate(config, "signed-in.tsx")),
				component(
					"controls.tsx",
					signInTemplate(
						config,
						hasUiPackage(config) ? "controls.ui.tsx" : "controls.plain.tsx",
					),
				),
				...methods.map((method) =>
					component(
						`${method}.tsx`,
						method === "email-password"
							? emailPasswordTemplate(config, twoFactor)
							: signInTemplate(config, `${method}.tsx`),
					),
				),
				...(twoFactor
					? [
							component(
								"two-factor.tsx",
								signInTemplate(config, "two-factor.tsx"),
							),
						]
					: []),
			],
		}),
		...webAuthDependency(config),
	];
}
