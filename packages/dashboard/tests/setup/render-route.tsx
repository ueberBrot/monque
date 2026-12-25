import { render } from "@testing-library/react";

import { createDashboardManagementApi } from "@/management-client";
import { DashboardProviders } from "@/providers";
import { createDashboardQueryClient } from "@/query-client";
import { getRouter } from "@/router";

export const renderDashboardRoute = async ({
  path,
  fetch,
  queryClient = createDashboardQueryClient(),
}: {
  readonly path: string;
  readonly fetch: typeof globalThis.fetch;
  readonly queryClient?: ReturnType<typeof createDashboardQueryClient>;
}): Promise<ReturnType<typeof getRouter>> => {
  window.history.pushState({}, "", path);

  const managementApi = createDashboardManagementApi({
    fetch,
    apiBaseUrl: "/",
    origin: window.location.origin,
  });

  const router = getRouter({
    managementApi,
    queryClient,
    runtimeConfig: { apiBaseUrl: "/", basePath: "/", pollingIntervalMs: 10_000 },
  });

  await router.load();
  render(<DashboardProviders queryClient={queryClient} router={router} />);

  return router;
};
