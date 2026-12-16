import { createClient } from "redis";
import { env } from "../env.js";

function openCache(url: string) {
  const client = createClient({
    url,
    disableOfflineQueue: true,
    socket: { connectTimeout: 1000, reconnectStrategy: false },
  });

  client.on("error", () => {
    if (connection?.client === client) discard(connection);
  });

  return { client, ready: client.connect() };
}

type Connection = ReturnType<typeof openCache>;
let connection: Connection | undefined;
let retryAfter = 0;

function discard(current: Connection) {
  if (connection !== current) return;

  connection = undefined;
  current.client.destroy();
  retryAfter = Date.now() + 1000;
  console.warn("Redis unavailable. Using uncached values.");
}

export function closeCache() {
  retryAfter = Infinity;
  const current = connection;
  connection = undefined;
  current?.client.destroy();
}

async function bounded<T>(
  current: Connection,
  operation: Promise<T>,
  timeoutMs: number,
) {
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => timeout.reject(new Error("Redis timeout")),
    timeoutMs,
  );

  try {
    return await Promise.race([operation, timeout.promise]);
  } catch {
    discard(current);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export async function readCache(key: string) {
  if (!env.REDIS_URL || Date.now() < retryAfter) return undefined;

  if (!connection) {
    try {
      connection = openCache(env.REDIS_URL);
    } catch {
      retryAfter = Date.now() + 1000;
      return undefined;
    }
  }

  const current = connection;
  return bounded(
    current,
    current.ready.then((client) => client.get(key)),
    current.client.isReady ? 500 : 1200,
  );
}

export async function writeCache(
  key: string,
  value: string,
  ttlSeconds: number,
) {
  if (!connection?.client.isReady) return;

  await bounded(
    connection,
    connection.client.set(key, value, {
      expiration: { type: "EX", value: ttlSeconds },
    }),
    500,
  );
}
