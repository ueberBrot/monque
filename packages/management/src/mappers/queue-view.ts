import type { QueueStats, QueueViewSummary } from "@monque/core";

import type {
  QueueStatsDto,
  QueueViewSummaryDto,
  QueueViewSummaryListDto,
} from "../schemas/index.js";

export const toQueueStatsDto = function toQueueStatsDto(stats: QueueStats): QueueStatsDto {
  const dto: QueueStatsDto = {
    pending: stats.pending,
    processing: stats.processing,
    completed: stats.completed,
    failed: stats.failed,
    cancelled: stats.cancelled,
    total: stats.total,
  };

  if (stats.avgTimeToCompletionMs !== undefined) {
    dto.avgTimeToCompletionMs = stats.avgTimeToCompletionMs;
  }

  return dto;
};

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
