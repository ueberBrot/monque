import type { QueueStats, QueueViewSummary } from "@monque/core";

import { presentValues } from "../present-values.js";
import type {
  QueueStatsDto,
  QueueViewSummaryDto,
  QueueViewSummaryListDto,
} from "../schemas/index.js";

export const toQueueStatsDto = ({
  avgTimeToCompletionMs,
  ...counts
}: QueueStats): QueueStatsDto => ({
  pending: counts.pending,
  processing: counts.processing,
  completed: counts.completed,
  failed: counts.failed,
  cancelled: counts.cancelled,
  total: counts.total,
  ...presentValues({ avgTimeToCompletionMs }),
});

const toQueueViewSummaryDto = function toQueueViewSummaryDto(
  queueView: QueueViewSummary,
): QueueViewSummaryDto {
  return {
    name: queueView.name,
    hasPersistedJobs: queueView.hasPersistedJobs,
    hasRegisteredWorker: queueView.hasRegisteredWorker,
    stats: toQueueStatsDto(queueView.stats),
    worker: queueView.worker
      ? {
          concurrency: queueView.worker.concurrency,
          activeCount: queueView.worker.activeCount,
          paused: queueView.worker.paused,
          hasSchema: queueView.worker.hasSchema,
          maxAttempts: queueView.worker.maxAttempts,
          baseRetryInterval: queueView.worker.baseRetryInterval,
          maxBackoffDelay: queueView.worker.maxBackoffDelay,
        }
      : null,
  };
};

export const toQueueViewSummaryListDto = function toQueueViewSummaryListDto(
  queueViews: readonly QueueViewSummary[],
): QueueViewSummaryListDto {
  return {
    queueViews: queueViews.map(toQueueViewSummaryDto),
  };
};
