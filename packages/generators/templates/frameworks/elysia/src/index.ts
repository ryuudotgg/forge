import { serve } from "srvx";
import { env } from "../env.js";
import { app, handleRequest } from "./app.js";

const server = serve({
  fetch: handleRequest,
  port: env.PORT,
  gracefulShutdown: false,
  silent: true,
});

await server.ready();
for (const hook of app.event.start ?? []) await hook.fn(app);
console.log(`Server is running on http://localhost:${env.PORT}!`);

async function shutdown() {
  process.off("SIGINT", shutdown);
  process.off("SIGTERM", shutdown);

  await server.close();
  for (const hook of app.event.stop ?? []) await hook.fn(app);
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
