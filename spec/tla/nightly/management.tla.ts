import { toQueueViewSummaryListDto } from "../../../packages/management/src/mappers/queue-view.ts";

let preserved = true;

export const view = (
  pending: 0 | 1 | 3,
  processing: 0 | 1,
  failed: 0 | 1,
  completed: 0 | 1,
  cancelled: 0 | 1,
  worker: boolean,
  paused: boolean,
  avg: 0 | 1 | 2,
) => {
  const total = pending + processing + failed + completed + cancelled;

  const counts = {
    pending,
    processing,
    failed,
    completed,
    cancelled,
    total,
  };

  const stats = avg === 2 ? counts : { ...counts, avgProcessingDurationMs: avg };

  const [row] = toQueueViewSummaryListDto([
    {
      stats,
      name: "queue",
      hasPersistedJobs: total > 0,
      hasRegisteredWorker: worker,

      worker: worker
        ? {
            paused,
            activeCount: processing,
            concurrency: 2,
            maxRetries: 1,
            baseRetryInterval: 0,
            maxBackoffDelay: 1,
            hasSchema: false,
          }
        : null,
    },
  ]).queueViews;

  const correctWorker = worker
    ? row.worker?.paused === paused && row.worker.activeCount === processing
    : row.worker === null;

  const correctStats = [
    row.stats.pending === pending,
    row.stats.processing === processing,
    row.stats.total === total,
    row.stats.failed === failed,
    row.stats.completed === completed,
    row.stats.cancelled === cancelled,
    row.stats.avgProcessingDurationMs === (avg === 2 ? undefined : avg),
  ].every(Boolean);

  const correctFlags = row.hasPersistedJobs === total > 0 && row.hasRegisteredWorker === worker;
  preserved =
    correctWorker &&
    correctFlags &&
    correctStats &&
    Object.keys(stats).length === Object.keys(row.stats).length;
};

export const queuePreserved = () => preserved;
