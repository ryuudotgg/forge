import { node } from "@elysiajs/node";
import { Elysia } from "elysia";
import { webOrigins } from "../env.js";
// __AUTH_IMPORT__
// __TRPC_IMPORT__

export const app = new Elysia({ adapter: node() });

const allowedHeaders = __ALLOWED_HEADERS__;

app.onRequest(async ({ request }) => {
  const path = new URL(request.url).pathname;
  const orpc = path.startsWith("/api/orpc/");
  if (!orpc && !path.startsWith("/api/auth/") && !path.startsWith("/api/trpc/"))
    return;

  if (request.method === "GET" || request.method === "HEAD") return;
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (orpc) return;

  const limit = 1024 * 1024;
  if (Number(request.headers.get("content-length")) > limit)
    return new Response(null, { status: 413 });

  const reader = request.clone().body?.getReader();
  if (!reader) return;

  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;

    bytes += value.byteLength;
    if (bytes > limit) {
      void reader.cancel();
      return new Response(null, { status: 413 });
    }
  }
});

app.get("/", () => ({ ok: true }));

// __TRPC_ROUTE__
// __AUTH_ROUTE__

export async function handleRequest(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  const crossOrigin = origin !== null && origin !== new URL(request.url).origin;
  if (crossOrigin && !webOrigins.includes(origin))
    return new Response(null, { status: 403, headers: { Vary: "Origin" } });

  const preflight = request.method === "OPTIONS" && origin !== null;
  const response = preflight
    ? new Response(null, { status: 204 })
    : await app.fetch(request);

  const headers = new Headers(response.headers);
  headers.append("Vary", "Origin");
  if (crossOrigin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Expose-Headers", "Content-Length");
  }

  if (preflight) {
    headers.set(
      "Access-Control-Allow-Methods",
      "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
    );

    headers.set("Access-Control-Allow-Headers", allowedHeaders.join(", "));
    headers.set("Access-Control-Max-Age", "600");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
