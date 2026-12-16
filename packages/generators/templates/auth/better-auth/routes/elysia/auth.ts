import { auth } from "@__SLUG__/auth";
import { withClientAddress } from "@__SLUG__/auth/client-address";
import type { Elysia } from "elysia";

export function registerAuthRoutes(app: Elysia) {
  app.all(
    "/api/auth/*",
    ({ request }) => {
      const address =
        "ip" in request && typeof request.ip === "string"
          ? request.ip
          : undefined;

      return auth.handler(withClientAddress(request, address));
    },
    { parse: "none" },
  );
}
