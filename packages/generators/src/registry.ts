export {
	backends,
	type ForgeRegistry,
	firstPartyRegistry as builtins,
	forgeRegistry,
} from "./registry/first-party";
export {
	AddonNotFoundError,
	findRemovalBlockers,
	loadAddonDefinition,
	loadDefinitionRegistry,
} from "./registry/loader";
