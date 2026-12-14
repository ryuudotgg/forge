import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  shared: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("production"),
  },

  server: {
    __SENDER__: __SENDER_SCHEMA__.optional(),
    __KEY__: __KEY_SCHEMA__.optional(),
  },

  runtimeEnvStrict: {
    NODE_ENV: process.env.NODE_ENV,
    __SENDER__: process.env.__SENDER__,
    __KEY__: process.env.__KEY__,
  },

  emptyStringAsUndefined: true,
  skipValidation: !!process.env.CI || shouldSkipValidation(),
});

function shouldSkipValidation() {
  const lifecycleEvent = process.env.npm_lifecycle_event;
  return lifecycleEvent === "check" || lifecycleEvent === "typegen";
}
