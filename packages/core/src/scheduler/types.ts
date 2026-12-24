/** The operations that a scheduler reports. */
export type MonqueOperation =
  | "intake.enqueue"
  | "intake.batch"
  | "intake.schedule"
  | "dispatch"
  | "claim.acquire"
  | "claim.release"
  | "execution"
  | "validation"
  | "worker"
  | "result.complete"
  | "result.fail"
  | "recovery";

/** How an operation ended. */
export interface MonqueOperationResult {
  /** An aborted worker counts as `interrupted`. */
  readonly outcome: "success" | "failure" | "interrupted";
  /** What the operation threw, if anything. */
  readonly error?: unknown;
  readonly durationMs: number;
}

/** One observed operation. */
export interface MonqueObservation {
  /**
   * Call `body` once, before `run` returns, in the async context that the operation must see.
   * `body` starts the operation and does not wait for it.
   */
  run: (body: () => void) => Promise<void> | void;
  /** Called once, after the operation. */
  end: (result: MonqueOperationResult) => Promise<void> | void;
}

/**
 * A telemetry integration. Nothing waits for its promises, its errors are ignored, and it cannot
 * skip or repeat an operation.
 */
export interface MonqueInstrumentation {
  /**
   * Called in the async context of the caller or of the surrounding operation. An operation in
   * the `background` has no caller, so it starts a trace of its own.
   */
  start: (
    operation: MonqueOperation,
    options: { readonly background: boolean },
  ) => MonqueObservation;
}

/**
 * The time source of a scheduler. All values are milliseconds. The scheduler uses it in the middle
 * of its own work, so only the callback of a timer can call the scheduler.
 */
export interface MonqueClock {
  /** Current Unix time. Job dates and schedules use it. */
  now: () => number;
  /** Time since any fixed point. It must never go backwards. Intervals and deadlines use it. */
  monotonicNow: () => number;
  /** Call `callback` once after `ms`, at most 2,147,483,647. Returns a function that cancels it. */
  setTimer: (callback: () => void, ms: number) => () => void;
}

/**
 * Configuration options for the Monque scheduler.
 *
 * @example
 * ```typescript
 * const monque = new Monque(db, {
 *   collectionName: 'jobs',
 *   pollInterval: 1000,
 *   maxRetries: 10,
 *   baseRetryInterval: 1000,
 *   shutdownTimeout: 30000,
 *   workerConcurrency: 5,      // Per-worker default
 *   instanceConcurrency: 20,   // Global instance limit
 * });
 * ```
 */
export interface MonqueOptions {
  /**
   * Time source for timestamps, timers and deadlines, for example a manual clock in a test.
   * @default the clock and timers of Node.js
   */
  clock?: MonqueClock;
  /**
   * Returns a number from 0 up to, but not including, 1. Retry jitter uses it.
   * @default Math.random
   */
  random?: () => number;
  /** Tracing and metrics, for example `openTelemetry()` from `@monque/core/opentelemetry`. */
  instrumentation?: MonqueInstrumentation;
  /**
   * Name of the MongoDB collection for storing jobs.
   * @default 'monque_jobs'
   */
  collectionName?: string;
  /**
   * Interval in milliseconds between polling for new jobs.
   * @default 1000
   */
  pollInterval?: number;
  /**
   * Maximum number of retry attempts before marking a job as permanently failed.
   * @default 10
   */
  maxRetries?: number;
  /**
   * Base interval in milliseconds for exponential backoff calculation.
   * Actual delay = 2^failCount * baseRetryInterval
   * @default 1000
   */
  baseRetryInterval?: number;
  /**
   * Maximum delay in milliseconds for exponential backoff.
   * If calculated delay exceeds this value, it will be capped.
   *
   * Defaults to 24 hours to prevent unbounded delays.
   * @default 86400000 (24 hours)
   */
  maxBackoffDelay?: number | undefined;
  /**
   * Timeout in milliseconds for graceful shutdown.
   * @default 30000
   */
  shutdownTimeout?: number;
  /**
   * Default number of concurrent jobs per worker.
   *
   * This is the per-worker concurrency limit applied when a worker is registered
   * without specifying its own `concurrency` option.
   *
   * @default 5
   */
  workerConcurrency?: number;
  /**
   * How long a claim stays valid without a heartbeat, in milliseconds.
   *
   * While a worker runs, a heartbeat extends the lease every tenth of this time, but at least
   * every 30 seconds, so a job can run longer than the lease. After a crash, another instance
   * runs the job once the lease expires. Choose a lease longer than any time your workers
   * block the event loop.
   *
   * @default 300000 (5 minutes)
   */
  leaseDuration?: number;
  /**
   * Unique identifier for this scheduler instance.
   * Used for atomic job claiming - each instance uses this ID to claim jobs.
   * Defaults to a randomly generated UUID v4.
   * @default crypto.randomUUID()
   */
  schedulerInstanceId?: string;
  /**
   * Configuration for automatic cleanup of completed, failed, and cancelled jobs.
   * If undefined, no cleanup is performed.
   */
  jobRetention?:
    | {
        /**
         * Age in milliseconds after which completed jobs are deleted.
         * Cleaned up based on 'updatedAt' timestamp.
         */
        completed?: number;
        /**
         * Age in milliseconds after which failed jobs are deleted.
         * Cleaned up based on 'updatedAt' timestamp.
         */
        failed?: number;
        /**
         * Age in milliseconds after which cancelled jobs are deleted.
         * Based on 'updatedAt'. Omit to retain cancelled jobs indefinitely.
         */
        cancelled?: number;
        /**
         * Interval in milliseconds for running the cleanup job.
         * @default 3600000 (1 hour)
         */
        interval?: number;
      }
    | undefined;
  /**
   * Maximum number of concurrent jobs processed by this instance across all registered workers.
   *
   * If reached, the scheduler will stop claiming new jobs until active jobs complete.
   * Use this to prevent a single instance from overwhelming system resources.
   *
   * Note: This is an instance-level limit. Each worker still respects its own `concurrency`
   * setting, but the total across all workers cannot exceed this limit.
   *
   * @example
   * ```typescript
   * const monque = new Monque(db, {
   *   instanceConcurrency: 10, // Instance processes max 10 jobs total
   *   workerConcurrency: 5,    // Each worker defaults to 5 concurrent jobs
   * });
   *
   * // With 3 workers at concurrency 5, normally 15 jobs could run.
   * // With instanceConcurrency: 10, only 10 jobs run at any time.
   * ```
   */
  instanceConcurrency?: number | undefined;
  /**
   * Skip automatic index creation during initialization.
   *
   * When `true`, `initialize()` will not create MongoDB indexes. Use this in production
   * environments where indexes are managed externally (e.g., via migration scripts or DBA
   * tooling). See the production checklist for the full list of required indexes.
   *
   * @default false
   */
  skipIndexCreation?: boolean;
  /**
   * Maximum allowed BSON byte size for job data payloads.
   *
   * When set, `enqueue()`, `enqueueMany()`, `now()`, and `schedule()` validate the payload size
   * using `BSON.calculateObjectSize()` before insertion. Jobs exceeding this limit
   * throw `PayloadTooLargeError`.
   *
   * When undefined, no size validation occurs.
   */
  maxPayloadSize?: number | undefined;
  /**
   * TTL in milliseconds for getQueueStats() and getQueueViewSummaries() counts.
   *
   * When set to a positive value, repeated getQueueStats() calls with the same
   * filter return cached results instead of re-executing the aggregation pipeline.
   * Each unique filter (job name) maintains its own cache entry.
   *
   * Set to 0 to disable cached snapshots. Concurrent reads still share one query.
   * @default 5000
   */
  statsCacheTtlMs?: number;
  /**
   * Interval in milliseconds between safety polls when change streams are active.
   *
   * When change streams are connected, the scheduler uses them as the primary
   * notification mechanism and only polls at this longer interval as a safety net
   * to catch any missed events. When change streams are unavailable, the scheduler
   * falls back to the standard `pollInterval`.
   *
   * @default 30000 (30 seconds)
   */
  safetyPollInterval?: number;
}

/** Processing state on one scheduler instance, optionally scoped to one job name. */
export interface ProcessingState {
  readonly instanceId: string;
  readonly name?: string;
  /** Effective pause state for the requested scope. */
  readonly paused: boolean;
  /** A scheduler-wide pause also prevents every named worker from claiming jobs. */
  readonly globallyPaused: boolean;
}
