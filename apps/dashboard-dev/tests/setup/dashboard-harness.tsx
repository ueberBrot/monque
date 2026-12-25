import { createMockManagementFetch } from "@dashboard-dev/mock/management-server";
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";

import { createDashboardManagementApi } from "@/management-client";
import { DashboardProviders } from "@/providers";
import { createDashboardQueryClient } from "@/query-client";
import { getRouter } from "@/router";

const createDashboardHarness = (
  pathname: string,
  {
    fetch = createMockManagementFetch(),
    pollingIntervalMs,
  }: {
    readonly fetch?: typeof globalThis.fetch;
    readonly pollingIntervalMs?: number | undefined;
  } = {},
) => {
  const managementApi = createDashboardManagementApi({
    fetch,
    apiBaseUrl: "/api",
    origin: "https://dashboard.test",
  });

  const queryClient = createDashboardQueryClient();

  const runtimeConfig = {
    apiBaseUrl: "/api",
    basePath: "/",
    ...(pollingIntervalMs !== undefined && { pollingIntervalMs }),
  };

  const router = getRouter(
    { managementApi, queryClient, runtimeConfig },
    { history: createMemoryHistory({ initialEntries: [pathname] }) },
  );

  return {
    router,
    render: () => render(<DashboardProviders queryClient={queryClient} router={router} />),
  };
};

export { createDashboardHarness };
