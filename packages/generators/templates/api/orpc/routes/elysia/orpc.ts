import { appRouter, reportServerError } from "@__SLUG__/orpc";
import { onError } from "@orpc/server";
import { BodyLimitPlugin, RPCHandler } from "@orpc/server/fetch";
import { SimpleCsrfProtectionHandlerPlugin } from "@orpc/server/plugins";
import type { Elysia } from "elysia";

const handler = new RPCHandler(appRouter, {
  plugins: [
    new SimpleCsrfProtectionHandlerPlugin(),
    new BodyLimitPlugin({ maxBodySize: 1024 * 1024 }),
  ],
  interceptors: [
    onError((error, { request }) =>
      reportServerError(error, request.url.pathname),
    ),
  ],
});

export function registerOrpcRoutes(app: Elysia) {
  app.all(
    "/api/orpc/*",
    async ({ request }) => {
      const nativeRequest =
        "_request" in request && request._request instanceof Request
          ? request._request
          : request;

      const { response } = await handler.handle(nativeRequest, {
        prefix: "/api/orpc",
        context: { headers: request.headers },
      });

      return response ?? new Response("Not Found", { status: 404 });
    },
    { parse: "none" },
  );
}
