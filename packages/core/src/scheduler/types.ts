import type { StandardSchemaV1 } from "@standard-schema/spec";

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
  /**
   * Call `callback` once after `ms`, at most 2,147,483,647. Returns a function that cancels it. With
   * `keepAlive: false`, the timer must not keep the process running.
   */
  setTimer: (
    callback: () => void,
    ms: number,
    options?: { readonly keepAlive?: boolean },
  ) => () => void;
}

/**
 * Options of a scheduler. The constructor throws a `MonqueError` for a value that is out of range.
 *
 * @example
 * ```typescript
 * const monque = new Monque(db, {
 *   collectionName: 'jobs',
 *   maxAttempts: 5,
 *   instanceConcurrency: 20,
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
   * MongoDB collection of the jobs. Schedulers that share it share the jobs.
   * @default 'monque_jobs'
   */
  collectionName?: string;
  /**
   * Milliseconds between two polls when no change stream is open.
   * @default 1000
   */
  pollInterval?: number;
  /**
   * The failed attempts after which a job fails for good, from 1. With 1, a failed job is not retried.
   * @default 10
   */
  maxAttempts?: number;
  /**
   * Delay before a retry in milliseconds, doubled for every failure: `2^failCount * baseRetryInterval`,
   * up to 25% shorter or longer at random.
   * @default 1000
   */
  baseRetryInterval?: number;
  /**
   * Longest delay before a retry in milliseconds.
   * @default 86400000 (24 hours)
   */
  maxBackoffDelay?: number | undefined;
  /**
   * How long `stop()` waits for running jobs, in milliseconds. After this time, `dispose()` aborts
   * their signals and waits until the handlers end.
   * @default 30000
   */
  shutdownTimeout?: number;
  /**
   * The most jobs that a worker runs at once, unless `register()` sets its `concurrency`.
   * @default 5
   */
  defaultWorkerConcurrency?: number;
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
   * Identifies this scheduler in the jobs that it claims. No two active schedulers can use the same
   * ID on one collection.
   * @default a random UUID
   */
  schedulerInstanceId?: string;
  /** Deletes finished jobs after a time. Without it, they stay in the collection. */
  jobRetention?:
    | {
        /** Delete completed jobs this many milliseconds after their last update. */
        completed?: number | undefined;
        /** Delete failed jobs this many milliseconds after their last update. */
        failed?: number | undefined;
        /** Delete cancelled jobs this many milliseconds after their last update. */
        cancelled?: number | undefined;
        /**
         * Milliseconds between two cleanups.
         * @default 3600000 (1 hour)
         */
        interval?: number | undefined;
      }
    | undefined;
  /**
   * The most jobs that this scheduler runs at once, over all its workers. Each worker also keeps its
   * own limit.
   * @default no limit
   */
  instanceConcurrency?: number | undefined;
  /**
   * Do not create indexes in `initialize()`, for example because a migration does it. The production
   * checklist lists the indexes that you then need.
   * @default false
   */
  skipIndexCreation?: boolean;
  /**
   * Largest payload in bytes of BSON, at most 16,711,680. A method that stores a larger one throws a
   * `PayloadTooLargeError`.
   * @default 16_711_680
   */
  maxPayloadSize?: number | undefined;
  /**
   * How long `getQueueStats()` and `getQueueViewSummaries()` repeat a result for the same filter, in
   * milliseconds. With 0, only calls at the same time share a result.
   * @default 5000
   */
  statsCacheTtl?: number;
  /**
   * Milliseconds between two polls while a change stream is open. These polls find jobs that the
   * stream did not report.
   * @default 30000
   */
  safetyPollInterval?: number;
}

export type RetryOptions = Pick<
  MonqueOptions,
  "maxAttempts" | "baseRetryInterval" | "maxBackoffDelay"
>;

/**
 * Options of `register()`. Retry options that are not set come from the scheduler.
 *
 * @example
 * ```typescript
 * monque.register('send-email', emailHandler, { concurrency: 3, maxAttempts: 5 });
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
   * @default `defaultWorkerConcurrency` of the scheduler
   */
  concurrency?: number;
  /**
   * Replace the worker of the same job name. Otherwise a second one throws a
   * `WorkerRegistrationError`.
   * @default false
   */
  replace?: boolean;
}

/** Options of `register()` for a job definition. Only the definition can have a schema. */
export type DefinedWorkerOptions = Omit<WorkerOptions, "schema"> & { schema?: never };

/** The ID and the pause state of a scheduler, or of one worker on it. */
export interface ProcessingState {
  readonly instanceId: string;
  readonly name?: string;
  /** Whether the scheduler, or the named worker, claims no jobs. */
  readonly paused: boolean;
  /** Whether the whole scheduler is paused, which also pauses every worker. */
  readonly globallyPaused: boolean;
}
