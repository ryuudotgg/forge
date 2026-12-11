// __CORS_IMPORT__
import "@tanstack/react-start";

import { appRouter, reportServerError } from "@__SLUG__/orpc";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { SimpleCsrfProtectionHandlerPlugin } from "@orpc/server/plugins";
import { createFileRoute } from "@tanstack/react-router";

const rpcHandler = new RPCHandler(appRouter, {
  plugins: [new SimpleCsrfProtectionHandlerPlugin()],
  interceptors: [
    onError((error, { request }) =>
      reportServerError(error, request.url.pathname),
    ),
  ],
});

async function handler({ request }: { readonly request: Request }) {
  const { matched, response } = await rpcHandler.handle(request, {
    prefix: "/api/orpc",
    context: { headers: request.headers },
  });

  if (matched) return __CORS_OPEN__response__CORS_CLOSE__;

  return __CORS_OPEN__new Response("Not Found", { status: 404 })__CORS_CLOSE__;
}

export const Route = createFileRoute("/api/orpc/$")({
  server: {
    handlers: {
      GET: handler,
      POST: handler,
      // __CORS_OPTIONS__
    },
  },
});
