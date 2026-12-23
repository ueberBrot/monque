import type { QueryClient } from "@tanstack/react-query";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { getRouter } from "@/router";

// Gate the import itself so production builds never load the devtools or emit their assets.
const DashboardDevtools =
  import.meta.env.DEV && import.meta.env.MODE !== "test"
    ? lazy(async () => {
        const module = await import("@/devtools");

        return { default: module.DashboardDevtools };
      })
    : null;

const DashboardProviders = ({
  queryClient,
  router,
}: {
  readonly queryClient: QueryClient;
  readonly router: ReturnType<typeof getRouter>;
}) => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <RouterProvider router={router} />
      {DashboardDevtools ? (
        <Suspense fallback={null}>
          <DashboardDevtools queryClient={queryClient} router={router} />
        </Suspense>
      ) : null}
    </TooltipProvider>
  </QueryClientProvider>
);

export { DashboardProviders };
