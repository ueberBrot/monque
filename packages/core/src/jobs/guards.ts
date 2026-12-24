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

/** Whether a job waits for its next run. */
export const isPendingJob = <T>(job: Job<T>): boolean => job.status === JobStatus.PENDING;

/** Whether a worker holds the job. */
export const isProcessingJob = <T>(job: Job<T>): boolean => job.status === JobStatus.PROCESSING;

/** Whether a job succeeded. A recurring job becomes pending again and never has this status. */
export const isCompletedJob = <T>(job: Job<T>): boolean => job.status === JobStatus.COMPLETED;

/** Whether a job failed for good. A job that waits for a retry is pending. */
export const isFailedJob = <T>(job: Job<T>): boolean => job.status === JobStatus.FAILED;

/** Whether a job was cancelled. */
export const isCancelledJob = <T>(job: Job<T>): boolean => job.status === JobStatus.CANCELLED;

/** Whether a job repeats on a cron expression. */
export const isRecurringJob = <T>(job: Job<T>): boolean =>
  job.repeatInterval !== undefined && job.repeatInterval !== null;
