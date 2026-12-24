import type { StandardSchemaV1 } from "@standard-schema/spec";

import type { JobHandler, PersistedJob } from "@/jobs";
import type { MonqueOptions } from "@/scheduler/types";

export type RetryOptions = Pick<
  MonqueOptions,
  "maxRetries" | "baseRetryInterval" | "maxBackoffDelay"
>;

/**
 * Options for registering a worker. Retry options override scheduler defaults
 * for this job name; omitted values inherit those defaults.
 *
 * @example
 * ```typescript
 * monque.register('send-email', emailHandler, {
 *   concurrency: 3,
 * });
 * ```
 */
export interface WorkerOptions<T = unknown> extends RetryOptions {
  /** Validate persisted input before handling it; the handler receives the schema output. */
  schema?: StandardSchemaV1<unknown, T>;
  /**
   * Number of concurrent jobs this worker can process.
   * @default 5 (uses workerConcurrency from MonqueOptions)
   */
  concurrency?: number;
  /**
   * Allow replacing an existing worker for the same job name.
   * If false (default) and a worker already exists, throws WorkerRegistrationError.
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
