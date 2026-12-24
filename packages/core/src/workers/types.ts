import type { StandardSchemaV1 } from "@standard-schema/spec";

import type { JobHandler, PersistedJob } from "@/jobs";
import type { MonqueOptions } from "@/scheduler/types";

export type RetryOptions = Pick<
  MonqueOptions,
  "maxRetries" | "baseRetryInterval" | "maxBackoffDelay"
>;

/**
 * Options of `register()`. Retry options that are not set come from the scheduler.
 *
 * @example
 * ```typescript
 * monque.register('send-email', emailHandler, { concurrency: 3, maxRetries: 5 });
 * ```
 */
export interface WorkerOptions<T = unknown> extends RetryOptions {
  /**
   * Checks the stored payload before each run. The handler gets the output of the schema. A payload
   * that does not match fails the job without a retry.
   */
  schema?: StandardSchemaV1<unknown, T>;
  /**
   * The most jobs that this worker runs at once.
   * @default `workerConcurrency` of the scheduler
   */
  concurrency?: number;
  /**
   * Replace the worker of the same job name. Otherwise a second one throws a
   * `WorkerRegistrationError`.
   * @default false
   */
  replace?: boolean;
}

/** A registered worker and the jobs that it runs. */
export interface WorkerRegistration<T = unknown> {
  readonly handler: JobHandler<T>;
  readonly concurrency: number;
  /** Worker options, or else the scheduler options from the time of the registration. */
  readonly retryOptions: RetryOptions &
    Required<Pick<RetryOptions, "maxRetries" | "baseRetryInterval">>;
  readonly schema?: StandardSchemaV1<unknown, T>;
  /** The jobs that run now. A replacement worker takes over the same set. */
  readonly activeJobs: Set<PersistedJob<T>>;
}
