import { readCache, writeCache } from "./cache.js";

interface CacheEntry {
  namespace: string;
  key: string;
  ttlSeconds: number;
}

export async function cachedExample(
  { namespace, key, ttlSeconds }: CacheEntry,
  load: () => Promise<string>,
): Promise<string> {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1)
    throw new RangeError("Use a positive whole number of seconds.");

  const cacheKey = `forge:${JSON.stringify([namespace, key])}`;
  const hit = await readCache(cacheKey);
  if (hit === undefined) return load();
  if (hit !== null) return hit;

  const value = await load();
  await writeCache(cacheKey, value, ttlSeconds);

  return value;
}
