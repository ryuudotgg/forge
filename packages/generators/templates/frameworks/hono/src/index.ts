import { serve } from "@hono/node-server";
import { env } from "../env.js";
import { app } from "./app.js";
__CACHE_IMPORT__

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`Server is running on http://localhost:${info.port}!`);
});

function shutdown() {
  __CLOSE_CACHE__
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
