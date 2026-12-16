import {
  dehydrate,
  HydrationBoundary,
  QueryClient,
} from "@tanstack/react-query";
import { orpc } from "@/orpc/client";
import { Health } from "@/orpc/health";

export default async function Page() {
  const queryClient = new QueryClient();

  await queryClient.prefetchQuery(orpc.health.queryOptions());

  return (
    <main className="relative flex min-h-screen items-center justify-center px-6 py-20">
__PROJECT_HEADING__
      <HydrationBoundary state={dehydrate(queryClient)}>
        <Health />
      </HydrationBoundary>
    </main>
  );
}
