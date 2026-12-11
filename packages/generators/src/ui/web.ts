import type { ForgeConfig, WebFramework } from "../config";
import type { ResolvedForgeConfig } from "../resolved-config";

export function hasUiPackage(config: ForgeConfig): boolean {
	return config.web !== undefined && config.style === "tailwind";
}

export function webUiPackage(config: ResolvedForgeConfig): string | undefined {
	return hasUiPackage(config) ? `@${config.slug}/ui` : undefined;
}

export function recordsUnstyledUi(
	config: ForgeConfig,
	installs: ReadonlyArray<{ readonly definitionId: string }>,
): boolean {
	return (
		!hasUiPackage(config) &&
		installs.some((install) => install.definitionId === "ui")
	);
}

export function webUiDependencies(config: ResolvedForgeConfig) {
	const ui = webUiPackage(config);
	return ui === undefined
		? []
		: [{ name: ui, version: "workspace:*", type: "dependencies" as const }];
}

export function webUiPaths(config: ResolvedForgeConfig) {
	const ui = webUiPackage(config);
	return ui === undefined ? {} : { [`${ui}/*`]: ["../../packages/ui/src/*"] };
}

const favicon = '{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }';

function stylesheetImport(ui: string | undefined) {
	return ui === undefined
		? ""
		: `import appCss from "${ui}/globals.css?url";\n`;
}

export function webRootMarkers(config: ResolvedForgeConfig) {
	const ui = webUiPackage(config);
	return {
		nextjs: {
			UI_IMPORTS:
				ui === undefined
					? ""
					: `import "${ui}/globals.css";\n\nimport { cn } from "${ui}/lib/utils";\n`,
			HTML_CLASS_NAME:
				ui === undefined
					? `\`\${geistMono.variable} \${geistSans.variable}\``
					: 'cn(\n        geistMono.variable,\n        geistSans.variable,\n        "bg-background font-sans text-foreground antialiased",\n      )',
		},
		"react-router": {
			UI_IMPORTS: stylesheetImport(ui),
			UI_STYLESHEET:
				ui === undefined ? "" : '  { rel: "stylesheet", href: appCss },\n',
		},
		"tanstack-router": {
			UI_IMPORTS: ui === undefined ? "" : `import "${ui}/globals.css";\n\n`,
		},
		"tanstack-start": {
			UI_IMPORTS: stylesheetImport(ui),
			HEAD_LINKS:
				ui === undefined
					? `    links: [${favicon}],\n`
					: `    links: [\n      ${favicon},\n      { rel: "stylesheet", href: appCss },\n    ],\n`,
		},
	} satisfies {
		readonly [Framework in WebFramework]: Readonly<Record<string, string>>;
	};
}
