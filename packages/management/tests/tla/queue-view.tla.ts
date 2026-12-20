import { toQueueViewSummaryListDto } from "../../src/mappers/queue-view.ts";

interface Counts {
  pending: 0 | 1 | 3;
  processing: 0 | 1;
  completed: 0 | 1;
  failed: 0 | 1;
  cancelled: 0 | 1;
  avgProcessingDurationMs?: 0 | 1;
}

let preserved = true;

export const project = (counts: Counts, registered: boolean, paused: boolean) => {
  const total =
    counts.pending + counts.processing + counts.completed + counts.failed + counts.cancelled;

  const stats = { ...counts, total };
  const worker = registered ? { activeCount: counts.processing, concurrency: 2, paused } : null;

  const [row] = toQueueViewSummaryListDto([
    { name: "email", hasPersistedJobs: total > 0, hasRegisteredWorker: registered, stats, worker },
  ]).queueViews;

  if (!row) {
    throw new Error("Missing queue summary");
  }

  const fields = [
    "pending",
    "processing",
    "completed",
    "failed",
    "cancelled",
    "avgProcessingDurationMs",
    "total",
  ] as const;

  const hasJobs = total > 0;

  const sameWorker =
    row.worker?.paused === worker?.paused && row.worker?.activeCount === worker?.activeCount;

  preserved =
    sameWorker &&
    row.hasRegisteredWorker === registered &&
    row.hasPersistedJobs === hasJobs &&
    fields.every((field) => row.stats[field] === stats[field]);
};

export const queuePreserved = () => preserved;
