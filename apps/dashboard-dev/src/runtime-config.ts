import { parseDashboardRuntimeConfig } from "@/runtime-config";
import type { DashboardRuntimeConfig } from "@/runtime-config";

import type { DashboardDevEnvironment } from "./environment.js";

const createDashboardRuntimeConfig = (
  environment: DashboardDevEnvironment,
): DashboardRuntimeConfig =>
  parseDashboardRuntimeConfig({
    apiBaseUrl: "/api",
    basePath: "/",
    pollingIntervalMs: environment.mode === "db" ? 1000 : 10_000,
  });

export { createDashboardRuntimeConfig };
