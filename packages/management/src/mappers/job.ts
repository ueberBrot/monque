import type { CursorPage, PersistedJob } from "@monque/core";

import { presentValues } from "../present-values.js";
import type { JobCursorPageDto, JobDto } from "../schemas/index.js";

export const toJobSummaryDto = (job: Omit<PersistedJob, "data">): JobDto => ({
  id: job._id.toHexString(),
  name: job.name,
  status: job.status,
  priority: job.priority ?? 0,
  payload: null,
  nextRunAt: job.nextRunAt.toISOString(),
  lockedAt: job.lockedAt?.toISOString() ?? null,
  claimedBy: job.claimedBy ?? null,
  lastHeartbeat: job.lastHeartbeat?.toISOString() ?? null,
  failCount: job.failCount,
  failureReason: job.failReason ?? null,
  createdAt: job.createdAt.toISOString(),
  updatedAt: job.updatedAt.toISOString(),
  ...presentValues({
    heartbeatInterval: job.heartbeatInterval,
    leaseExpiresAt: job.leaseExpiresAt?.toISOString(),
    repeatInterval: job.repeatInterval,
    timezone: job.timezone,
    uniqueKey: job.uniqueKey,
  }),
});

export const toJobSummaryPageDto = function toJobSummaryPageDto(
  page: Omit<CursorPage, "jobs"> & { jobs: Omit<PersistedJob, "data">[] },
): JobCursorPageDto {
  return { ...page, jobs: page.jobs.map(toJobSummaryDto) };
};
