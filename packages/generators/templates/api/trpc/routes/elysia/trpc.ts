// __AUTH_IMPORT__
import { appRouter, createTRPCContext } from "@__SLUG__/trpc";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import type { Elysia } from "elysia";

export function registerTrpcRoutes(app: Elysia) {
  app.all(
    "/api/trpc/*",
    ({ request }) =>
      fetchRequestHandler({
        req: request,
        router: appRouter,
        endpoint: "/api/trpc",
        createContext: () =>
          createTRPCContext({ /* __AUTH_ARG__ */ headers: request.headers }),
      }),
    { parse: "none" },
  );
}
