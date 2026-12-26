import type { ReactElement } from "react";

import { DashboardState } from "@/components/dashboard-state";
import { Button } from "@/components/ui/button";

import { createDashboardManagementApi } from "./management-client.js";
import { DashboardProviders } from "./providers.js";
import { createDashboardQueryClient } from "./query-client.js";
import { getRouter } from "./router.js";
import { parseDashboardRuntimeConfig } from "./runtime-config.js";

const createDashboardContent = (
  config: Parameters<typeof parseDashboardRuntimeConfig>[0],
): ReactElement => {
  try {
    const runtimeConfig = parseDashboardRuntimeConfig(config);
    const managementApi = createDashboardManagementApi(runtimeConfig);
    const queryClient = createDashboardQueryClient();
    const router = getRouter({ managementApi, queryClient, runtimeConfig });

    return <DashboardProviders queryClient={queryClient} router={router} />;
  } catch (error) {
    console.error(error);

    return (
      <main className="mx-auto max-w-2xl p-6">
        <DashboardState
          title="Dashboard configuration error"
          description="The dashboard could not start. Ask the administrator of the application to check the dashboard configuration, then reload this page."
          tone="danger"
        >
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              window.location.reload();
            }}
          >
            Reload page
          </Button>
        </DashboardState>
      </main>
    );
  }
};

export { createDashboardContent };
