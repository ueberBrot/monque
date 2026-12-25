import { useQuery } from "@tanstack/react-query";
import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { z } from "zod";

import { ProcessingControls } from "@/components/processing-controls";
import { QueryFreshness } from "@/components/query-freshness";
import { parseJobsRouteSearch } from "@/features/jobs/job-list-search";
import { useDocumentVisiblePollingInterval } from "@/lib/document-visibility";
import { resolveDashboardReadState } from "@/management-errors";

import {
  QueueViewDetailHeader,
  QueueViewDetailLoadingState,
  QueueViewJobsTable,
  QueueViewsErrorState,
} from "./-queue-views.shared.js";

const DEFAULT_QUEUE_VIEW_JOBS_LIMIT = 50;

/** Search parameters of a Queue View. An invalid value falls back to its default. */
const QueueViewDetailSearchSchema = z.object({
  cursor: z.string().optional().catch(undefined),
  limit: z.coerce.number().int().min(1).max(100).optional().catch(undefined),
});

const routeApi = getRouteApi("/queue-views/$name");

const QueueViewDetailRoute = () => {
  const { managementApi, runtimeConfig } = routeApi.useRouteContext();
  const { name } = routeApi.useParams();
  const search = routeApi.useSearch();
  const refetchInterval = useDocumentVisiblePollingInterval(runtimeConfig.pollingIntervalMs);
  const statsInterval = useDocumentVisiblePollingInterval(runtimeConfig.pollingIntervalMs, 3);

  const queueViewsQuery = useQuery({
    ...managementApi.orpc.queueViews.queryOptions({ input: { name } }),
    refetchInterval: statsInterval,
  });

  const jobsQuery = useQuery({
    ...managementApi.orpc.jobs.queryOptions({
      input: {
        view: "summary",
        cursor: search.cursor,
        limit: String(search.limit ?? DEFAULT_QUEUE_VIEW_JOBS_LIMIT),
        name,
      },
    }),
    refetchInterval,
  });

  const refetchQueueViewDetail = (): void => {
    void queueViewsQuery.refetch();
    void jobsQuery.refetch();
  };

  if (queueViewsQuery.isPending || jobsQuery.isPending) {
    return <QueueViewDetailLoadingState />;
  }

  const readState = resolveDashboardReadState({
    errors: [queueViewsQuery.error, jobsQuery.error],
    hasData: queueViewsQuery.data !== undefined && jobsQuery.data !== undefined,
    resource: "queue-views",
    failureTitle: `${name} failed to load`,
    refreshFailureTitle: `${name} could not be refreshed`,
  });

  const errorPanel = readState.error ? (
    <QueueViewsErrorState
      state={readState.error}
      fetching={queueViewsQuery.isFetching || jobsQuery.isFetching}
      onRetry={refetchQueueViewDetail}
    />
  ) : null;

  if (!readState.showContent || !queueViewsQuery.data || !jobsQuery.data) {
    return errorPanel;
  }

  const queueView = queueViewsQuery.data.queueViews.find((candidate) => candidate.name === name);

  const stats = queueView?.stats ?? {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    total: 0,
  };

  return (
    <div className="grid gap-4">
      {errorPanel}
      <QueueViewDetailHeader name={name} queueView={queueView} stats={stats} />
      {queueView?.hasRegisteredWorker === true ? (
        <ProcessingControls
          managementApi={managementApi}
          name={name}
          pollingIntervalMs={runtimeConfig.pollingIntervalMs}
        />
      ) : null}
      <Link
        to="/jobs"
        search={parseJobsRouteSearch({ name })}
        className="w-fit text-sm font-medium text-primary underline underline-offset-4"
      >
        Filter and manage jobs
      </Link>
      <QueueViewJobsTable
        search={search}
        freshness={
          <QueryFreshness
            updatedAt={Math.min(jobsQuery.dataUpdatedAt, queueViewsQuery.dataUpdatedAt)}
            fetching={jobsQuery.isFetching || queueViewsQuery.isFetching}
            paused={jobsQuery.fetchStatus === "paused" || queueViewsQuery.fetchStatus === "paused"}
            pollingIntervalMs={runtimeConfig.pollingIntervalMs}
          />
        }
        name={name}
        jobsPage={jobsQuery.data}
        onRefresh={refetchQueueViewDetail}
      />
    </div>
  );
};

export const Route = createFileRoute("/queue-views/$name")({
  validateSearch: (search) => QueueViewDetailSearchSchema.parse(search),
  component: QueueViewDetailRoute,
  pendingComponent: QueueViewDetailLoadingState,
});
