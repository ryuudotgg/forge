import { auth } from "@__SLUG__/auth";
import { forwardedFor } from "@__SLUG__/auth/client-address";
import { toNodeHandler } from "better-auth/node";
import type { Express, NextFunction, Request, Response } from "express";
import express from "express";

// better-call reads a consumed body back from req.body, and an empty string there fails as invalid JSON.
const limitBody = express.text({
  limit: 1024 * 1024,
  type: (req) => req.headers["content-length"] !== "0",
});

export function registerAuthRoutes(app: Express) {
  app.all(
    "/api/auth/*splat",
    limitBody,
    anchorClientAddress,
    toNodeHandler(auth),
    rejectTooLarge,
  );
}

function rejectTooLarge(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  if (error instanceof Error && "status" in error && error.status === 413)
    res.sendStatus(413);
  else next(error);
}

function anchorClientAddress(req: Request, _res: Response, next: NextFunction) {
  const inbound = req.headers["x-forwarded-for"];
  const address = forwardedFor(
    Array.isArray(inbound) ? inbound.join(", ") : inbound,
    req.socket.remoteAddress,
  );

  if (address === undefined) delete req.headers["x-forwarded-for"];
  else req.headers["x-forwarded-for"] = address;

  next();
}
