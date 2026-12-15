import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  server: {
    __CLIENT_ID__,
    __COOKIE_PASSWORD__,
  },
  client: {
    __REDIRECT_URI__,
  },
  shared: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
  },
  experimental__runtimeEnv: {
    NEXT_PUBLIC_WORKOS_REDIRECT_URI:
      process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI,
    NODE_ENV: process.env.NODE_ENV,
  },
  emptyStringAsUndefined: true,
  skipValidation: process.argv[2] === "typegen",
  onValidationError(issues) {
    const keys = issues.map((issue) => issue.path?.[0]).join(", ");
    throw new Error(`Invalid environment variables: ${keys}`);
  },
});
