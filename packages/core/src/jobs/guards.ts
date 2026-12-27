import { JobStatus } from "./types.js";
import type { Job, JobDefinition, JobInput } from "./types.js";

declare const matched: unique symbol;

/**
 * A job that has the name of a definition. The mark exists only in the types. Without it, TypeScript
 * would exclude every other job with the same payload type after a check that fails.
 */
export interface MatchedJob<T> extends Job<T> {
  readonly [matched]: true;
}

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
export const isJobOf = <Definition extends JobDefinition>(
  job: Job,
  { name }: Definition,
): job is MatchedJob<JobInput<Definition>> => job.name === name;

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
