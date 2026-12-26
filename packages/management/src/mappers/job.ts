import type { PersistedJob } from "@monque/core";

import { presentValues } from "../present-values.js";
import type { JobDto } from "../schemas/index.js";

const FIRST_DATE = Date.parse("0000-01-01T00:00:00.000Z");
const LAST_DATE = Date.parse("9999-12-31T23:59:59.999Z");

/**
 * A date string of the API has a year of four digits, but a stored job can have any date or none.
 * MongoDB sorts a missing date first. It can also store dates that are NaN in JavaScript.
 */
const toDateString = (date: Date | null | undefined): string => {
  const time = date?.getTime() ?? FIRST_DATE;

  return new Date(
    Number.isNaN(time) ? LAST_DATE : Math.min(Math.max(time, FIRST_DATE), LAST_DATE),
  ).toISOString();
};

export const toJobSummaryDto = (job: Omit<PersistedJob, "data">): JobDto => ({
  id: job._id.toHexString(),
  name: job.name,
  status: job.status,
  priority: job.priority ?? 0,
  payload: null,
  nextRunAt: toDateString(job.nextRunAt),
  lockedAt: job.lockedAt ? toDateString(job.lockedAt) : null,
  claimedBy: job.claimedBy ?? null,
  lastHeartbeat: job.lastHeartbeat ? toDateString(job.lastHeartbeat) : null,
  failCount: job.failCount,
  failureReason: job.failReason ?? null,
  createdAt: toDateString(job.createdAt),
  updatedAt: toDateString(job.updatedAt),
  ...presentValues({
    heartbeatInterval: job.heartbeatInterval,
    leaseExpiresAt: job.leaseExpiresAt && toDateString(job.leaseExpiresAt),
    repeatInterval: job.repeatInterval,
    timezone: job.timezone,
    uniqueKey: job.uniqueKey,
  }),
});
