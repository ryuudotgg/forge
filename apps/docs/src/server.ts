import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";

const types = new Map([
	[".css", "text/css"],
	[".html", "text/html; charset=utf-8"],
	[".js", "text/javascript"],
	[".md", "text/markdown; charset=utf-8"],
	[".json", "application/json"],
	[".svg", "image/svg+xml"],
	[".woff2", "font/woff2"],
]);

export function staticServer(root = "dist") {
	return createServer(async (request, response) => {
		const { pathname } = new URL(request.url ?? "/", "http://localhost");
		const file = join(
			root,
			pathname,
			pathname.endsWith("/") ? "index.html" : "",
		);

		try {
			const data = await readFile(file);
			response.setHeader(
				"Content-Type",
				types.get(extname(file)) ?? "text/plain",
			);

			response.end(data);
		} catch {
			response.writeHead(404).end();
		}
	});
}
