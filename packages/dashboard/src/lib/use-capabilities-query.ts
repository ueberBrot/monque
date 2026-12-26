import { useQuery } from "@tanstack/react-query";

import type { DashboardManagementApi } from "@/management-client";

import { useDocumentVisiblePollingInterval } from "./document-visibility.js";

export const useCapabilitiesQuery = (
  managementApi: DashboardManagementApi,
  pollingIntervalMs: number | undefined,
) => {
  const refetchInterval = useDocumentVisiblePollingInterval(pollingIntervalMs, 6);

  return useQuery({ ...managementApi.orpc.capabilities.queryOptions(), refetchInterval });
};
