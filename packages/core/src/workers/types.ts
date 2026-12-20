import type { StandardSchemaV1 } from "@standard-schema/spec";
import type * as Effect from "effect/Effect";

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

/**
 * Internal worker registration with handler and options.
 * Tracks the handler, concurrency limit, and currently active jobs.
 */
export interface WorkerRegistration<T = unknown> {
  /** The job handler function */
  readonly handler: JobHandler<T>;
  /** Native handler, when registered through the Effect interface. */
  readonly effectHandler?: (job: PersistedJob<T>) => Effect.Effect<void, unknown>;
  /** Maximum concurrent jobs for this worker */
  readonly concurrency: number;
  /** Retry settings captured when this worker was registered */
  readonly retryOptions?: RetryOptions;
  /** Optional payload validator for this worker's executions */
  readonly schema?: StandardSchemaV1<unknown, T>;
  /** Map of active claim IDs to their job data */
  readonly activeJobs: ReadonlyMap<string, PersistedJob<T>>;
}
