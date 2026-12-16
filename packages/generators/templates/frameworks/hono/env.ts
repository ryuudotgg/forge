import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("production"),

    PORT: z.coerce.number().int().positive().default(3001),
    __WEB_URL_SCHEMA__
    __REDIS_SCHEMA__
    // __WEB_URLS_SCHEMA__
  },

  runtimeEnv: process.env,

  emptyStringAsUndefined: true,
  skipValidation: !!process.env.CI || shouldSkipValidation(),
});

function shouldSkipValidation() {
  const lifecycleEvent = process.env.npm_lifecycle_event;
  return lifecycleEvent === "check" || lifecycleEvent === "typegen";
}
// __WEB_ORIGINS__
