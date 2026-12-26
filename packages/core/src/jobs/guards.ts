import type { Job, JobStatusType, PersistedJob } from "./types.js";
import { JobStatus } from "./types.js";

/** Whether a job is stored and has an `_id`. Narrows the type to `PersistedJob`. */
export const isPersistedJob = <T>(job: Job<T>): job is PersistedJob<T> =>
  job._id !== undefined && job._id !== null;

/**
 * Whether a value is a job status, for example one from a query string. Narrows the type.
 *
 * @example
 * ```typescript
 * const { status } = req.query;
 *
 * if (!isValidJobStatus(status)) {
 *   return res.sendStatus(400);
 * }
 *
 * const page = await monque.getJobsWithCursor({ filter: { status } });
 * ```
 */
export const isValidJobStatus = (value: unknown): value is JobStatusType =>
  typeof value === "string" && Object.values(JobStatus).some((status) => status === value);

/** Whether a job repeats on a cron expression. */
export const isRecurringJob = <T>(job: Job<T>): boolean => (job.repeatInterval ?? "") !== "";
