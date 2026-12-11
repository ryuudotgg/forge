import { defineRegistry, templateSource } from "../src/index";

const source = templateSource({ read: () => "", list: () => [] });

defineRegistry({
	frameworks: [],
	templates: [],
	addons: [],
});

defineRegistry({
	frameworks: [],
	templates: [],
	addons: [],
	recipes: [],
	assets: [],
	templateSource: source,
});

// @ts-expect-error recipes require a template source
defineRegistry({
	frameworks: [],
	templates: [],
	addons: [],
	recipes: [],
	assets: [],
});

// @ts-expect-error a template source requires recipes
defineRegistry({
	frameworks: [],
	templates: [],
	addons: [],
	templateSource: source,
});
