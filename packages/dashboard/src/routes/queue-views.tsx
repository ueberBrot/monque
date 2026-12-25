import { useQuery } from "@tanstack/react-query";
import { createFileRoute, getRouteApi, Outlet, useMatchRoute } from "@tanstack/react-router";

import { QueryFreshness, RefreshButton } from "@/components/query-freshness";
import { useDocumentVisiblePollingInterval } from "@/lib/document-visibility";
import { resolveDashboardReadState } from "@/management-errors";

import {
  QueueViewsEmptyState,
  QueueViewsErrorState,
  QueueViewsLoadingState,
  QueueViewsOverview,
} from "./-queue-views.shared.js";

const routeApi = getRouteApi("/queue-views");

const QueueViewsListRoute = () => {
  const { managementApi, runtimeConfig } = routeApi.useRouteContext();
  const refetchInterval = useDocumentVisiblePollingInterval(runtimeConfig.pollingIntervalMs, 3);

  const queueViewsQuery = useQuery({
    ...managementApi.orpc.queueViews.queryOptions(),
    refetchInterval,
  });

  if (queueViewsQuery.isPending) {
    return <QueueViewsLoadingState />;
  }

  const readState = resolveDashboardReadState({
    errors: [queueViewsQuery.error],
    hasData: queueViewsQuery.data !== undefined,
    resource: "queue-views",
    refreshFailureTitle: "Queue Views could not be refreshed",
  });

  const errorPanel = readState.error ? (
    <QueueViewsErrorState
      state={readState.error}
      fetching={queueViewsQuery.isFetching}
      onRetry={() => {
        void queueViewsQuery.refetch();
      }}
    />
  ) : null;

  if (!readState.showContent || !queueViewsQuery.data) {
    return errorPanel;
  }

  const content =
    queueViewsQuery.data.queueViews.length === 0 ? (
      <QueueViewsEmptyState />
    ) : (
      <QueueViewsOverview
        queueViews={queueViewsQuery.data.queueViews}
        refresh={
          <div className="flex flex-wrap items-center gap-3">
            <QueryFreshness
              updatedAt={queueViewsQuery.dataUpdatedAt}
              fetching={queueViewsQuery.isFetching}
              paused={queueViewsQuery.fetchStatus === "paused"}
              pollingIntervalMs={runtimeConfig.pollingIntervalMs}
            />
            <RefreshButton
              onRefresh={() => {
                void queueViewsQuery.refetch();
              }}
              fetching={queueViewsQuery.isFetching}
            />
          </div>
        }
      />
    );

  return (
    <div className="grid min-w-0 gap-6">
      {errorPanel}
      {content}
    </div>
  );
};

const QueueViewsRoute = () => {
  const matchRoute = useMatchRoute();

  return matchRoute({ to: "/queue-views/$name" }) === false ? <QueueViewsListRoute /> : <Outlet />;
};

export const Route = createFileRoute("/queue-views")({
  component: QueueViewsRoute,
  pendingComponent: QueueViewsLoadingState,
});
