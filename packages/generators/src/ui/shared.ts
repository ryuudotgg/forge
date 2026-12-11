import type { ForgeConfig } from "../config";
import type { ResolvedForgeConfig } from "../resolved-config";

export function uiStyle(config: ForgeConfig) {
	return (config.uiLibrary ?? "base-ui") === "base-ui"
		? "base-vega"
		: "radix-vega";
}

export function uiComponentsJson(config: ResolvedForgeConfig) {
	const slug = config.slug;
	const shadcnStyle = uiStyle(config);
	return {
		$schema: "https://ui.shadcn.com/schema.json",
		style: shadcnStyle,
		rsc: true,
		tsx: true,
		tailwind: {
			config: "",
			css: "src/styles/globals.css",
			baseColor: "neutral",
			cssVariables: true,
		},
		iconLibrary: "lucide",
		aliases: {
			components: `@${slug}/ui/components`,
			utils: `@${slug}/ui/lib/utils`,
			hooks: `@${slug}/ui/hooks`,
			lib: `@${slug}/ui/lib`,
			ui: `@${slug}/ui/components`,
		},
	};
}
