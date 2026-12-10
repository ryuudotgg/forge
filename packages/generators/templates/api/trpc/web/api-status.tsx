"use client";

import { api } from "../trpc/react";

export function ApiStatus() {
  const health = api.health.useQuery();
  return (
    <p className="text-sm">
      {health.isError
        ? "We couldn't reach the API."
        : health.data
          ? `The API answered ${health.data.status}.`
          : "Checking the API."}
    </p>
  );
}
