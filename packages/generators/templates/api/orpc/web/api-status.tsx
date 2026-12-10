"use client";

import { useQuery } from "@tanstack/react-query";
import { orpc } from "../orpc/client";

export function ApiStatus() {
  const health = useQuery(orpc.health.queryOptions());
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
