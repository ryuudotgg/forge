const limit = 8 * 1024;

function base64url(bytes: Uint8Array) {
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
}

export function stackLink(
	choices: Record<string, string | string[]>,
	apps?: { framework: string; client?: boolean; port?: number }[],
) {
	const json = JSON.stringify({
		...choices,
		webApps: apps?.map(({ framework, client, port }) => ({
			framework,
			client,
			port,
		})),
	});

	const bytes = new TextEncoder().encode(json);
	if (bytes.length > limit) return;

	const url = `${location.origin}/builder/#v1=${base64url(bytes)}`;
	if (url.length <= limit) return url;
}

function readPayload(): unknown {
	if (location.href.length > limit) return;

	const payload = /^#v1=([\w-]+)$/.exec(location.hash)?.[1];
	if (!payload) return;

	try {
		const binary = atob(payload.replaceAll("-", "+").replaceAll("_", "/"));
		const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
		if (base64url(bytes) !== payload) return;

		return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
	} catch {
		return;
	}
}

export function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readStackLink(
	fields: ReadonlyMap<string, HTMLInputElement | HTMLSelectElement>,
) {
	const input = readPayload();
	if (!record(input)) return;

	for (const key of Object.keys(input))
		if (fields.get(key) instanceof HTMLInputElement) return;

	const config = { ...input, name: "my-app" };
	if (Array.isArray(input.webApps)) {
		const webApps = [];
		for (const [index, app] of input.webApps.entries()) {
			if (!record(app) || "name" in app) return;
			webApps.push({ ...app, name: `app-${index + 1}` });
		}

		return { ...config, webApps };
	}

	return config;
}
