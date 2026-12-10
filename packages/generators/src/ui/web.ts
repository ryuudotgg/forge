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

const rootMarkers: {
	readonly [Framework in WebFramework]: (
		ui: string | undefined,
	) => Record<string, string>;
} = {
	nextjs: (ui) => ({
		"// __UI_IMPORTS__\n":
			ui === undefined
				? ""
				: `import "${ui}/globals.css";\n\nimport { cn } from "${ui}/lib/utils";\n`,
		HTML_CLASS_NAME:
			ui === undefined
				? `\`\${geistMono.variable} \${geistSans.variable}\``
				: 'cn(\n        geistMono.variable,\n        geistSans.variable,\n        "bg-background font-sans text-foreground antialiased",\n      )',
	}),
	"react-router": (ui) => ({
		"// __UI_IMPORTS__\n": stylesheetImport(ui),
		"  // __UI_STYLESHEET__\n":
			ui === undefined ? "" : '  { rel: "stylesheet", href: appCss },\n',
	}),
	"tanstack-router": (ui) => ({
		"// __UI_IMPORTS__\n":
			ui === undefined ? "" : `import "${ui}/globals.css";\n\n`,
	}),
	"tanstack-start": (ui) => ({
		"// __UI_IMPORTS__\n": stylesheetImport(ui),
		"    // __HEAD_LINKS__\n":
			ui === undefined
				? `    links: [${favicon}],\n`
				: `    links: [\n      ${favicon},\n      { rel: "stylesheet", href: appCss },\n    ],\n`,
	}),
};

export function webRootMarkers(
	config: ResolvedForgeConfig,
	framework: WebFramework,
): Record<string, string> {
	return rootMarkers[framework](webUiPackage(config));
}
