import type { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render } from "@testing-library/react";

import { createDashboardManagementApi } from "@/management-client";
import { DashboardProviders } from "@/providers";
import { createDashboardQueryClient } from "@/query-client";
import { getRouter } from "@/router";

export const renderDashboardRoute = async ({
  path,
  fetch,
  queryClient = createDashboardQueryClient(),
  apiBaseUrl = "/",
  pollingIntervalMs,
}: {
  readonly path: string;
  readonly fetch: typeof globalThis.fetch;
  readonly queryClient?: QueryClient;
  readonly apiBaseUrl?: string;
  readonly pollingIntervalMs?: number | undefined;
}): Promise<ReturnType<typeof getRouter>> => {
  const managementApi = createDashboardManagementApi({
    fetch,
    apiBaseUrl,
    origin: window.location.origin,
  });

  const router = getRouter(
    { managementApi, queryClient, runtimeConfig: { apiBaseUrl, pollingIntervalMs, basePath: "/" } },
    { history: createMemoryHistory({ initialEntries: [path] }) },
  );

  await router.load();
  render(<DashboardProviders queryClient={queryClient} router={router} />);

  return router;
};

export const refetchQueries = async (queryClient: QueryClient) => {
  await act(async () => {
    await queryClient.refetchQueries();
  });
};
