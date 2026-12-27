import { JobStatus } from "./types.js";
import type { Job, JobDefinition } from "./types.js";

/**
 * Whether a job has the name of a definition. Narrows `job.data` to the payload that you enqueue.
 * Monque does not check the stored payload here.
 *
 * @example
 * ```typescript
 * monque.on('job:fail', ({ job }) => {
 *   if (isJobOf(job, sendEmail)) {
 *     console.error('No email for', job.data.to);
 *   }
 * });
 * ```
 */
export const isJobOf = <T>(job: Job, { name }: JobDefinition<T, unknown>): job is Job<T> =>
  job.name === name;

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
 * const page = await monque.listJobs({ filter: { status } });
 * ```
 */
export const isValidJobStatus = (value: unknown): value is JobStatus =>
  typeof value === "string" && Object.values(JobStatus).some((status) => status === value);

/** Whether a job repeats on a cron expression. */
export const isRecurringJob = <T>(job: Job<T>): boolean => (job.repeatInterval ?? "") !== "";
