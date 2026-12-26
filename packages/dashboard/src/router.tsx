import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import type { RouterHistory } from "@tanstack/react-router";

import {
  DashboardRouteError,
  DashboardRouteNotFound,
  DashboardRoutePending,
} from "./components/route-feedback.js";
import type { DashboardRouterContext } from "./router-context.js";
import { routeTree } from "./routeTree.gen";

const getRouter = (
  context: DashboardRouterContext,
  { history }: { readonly history?: RouterHistory } = {},
) =>
  createTanStackRouter({
    routeTree,
    defaultErrorComponent: DashboardRouteError,
    defaultPendingComponent: DashboardRoutePending,
    defaultNotFoundComponent: DashboardRouteNotFound,
    basepath: context.runtimeConfig.basePath,
    context,
    ...(history && { history }),
    scrollRestoration: true,
    scrollToTopSelectors: ["#main-content"],
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}

export { getRouter };
