import type { Manifest } from "@ryuugg/core";
import { backends, projectRuntimes } from "@ryuugg/generators";
import { withFrameworkPlatforms } from "./schema";

export function normalizedSettings(stored: Manifest["config"]) {
	const backend = backends.normalize(stored.backend);
	return withFrameworkPlatforms(
		withOfferedRuntime(backend === undefined ? stored : { ...stored, backend }),
	);
}

export function announcedRuntime(config: Manifest["config"]) {
	const runtime = projectRuntimes.normalize(config.runtime);
	return runtime === undefined || projectRuntimes.available(runtime)
		? undefined
		: runtime;
}

function withOfferedRuntime(config: Manifest["config"]): Manifest["config"] {
	return announcedRuntime(config) === undefined
		? config
		: { ...config, runtime: "Node.js" };
}
