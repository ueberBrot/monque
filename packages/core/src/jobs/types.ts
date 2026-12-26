import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { ClientSession, ObjectId } from "mongodb";

/**
 * The states of a job.
 *
 * - Pending to processing: a worker claims the job.
 * - Processing to completed: the job succeeded. A recurring job becomes pending again.
 * - Processing to pending: the job failed and has retries left, its lease expired, or the worker was
 *   paused or the scheduler stopped before the handler started.
 * - Processing to failed: the job failed and has no retries left, or it cannot be retried.
 * - Pending to cancelled: `cancelJob()` or `cancelJobs()`.
 * - Failed or cancelled to pending: `retryJob()` or `retryJobs()`.
 */
export const JobStatus = {
  /** Waits for its next run. */
  PENDING: "pending",
  /** A worker holds it. */
  PROCESSING: "processing",
  /** Succeeded. */
  COMPLETED: "completed",
  /** Failed for good, with no automatic retry left. */
  FAILED: "failed",
  /** Cancelled by the application. */
  CANCELLED: "cancelled",
} as const;

/** Every value of `JobStatus`. */
export type JobStatusType = (typeof JobStatus)[keyof typeof JobStatus];

/**
 * A job as Monque stores it.
 *
 * @template T - Type of the payload
 */
export interface Job<T = unknown> {
  _id?: ObjectId;
  /** Selects the worker that runs the job. */
  name: string;
  /** Payload for the handler. */
  data: T;
  status: JobStatusType;
  /** Among due jobs with the same name, higher values run first. Defaults to 0. */
  priority?: number;
  /** The job is due from this date on. */
  nextRunAt: Date;
  /** When a worker claimed the job. */
  lockedAt?: Date | null;
  /** `schedulerInstanceId` of the scheduler that runs the job. */
  claimedBy?: string | null;
  /** Identifies one claim. Every claim of the job gets a new value. */
  claimId?: string;
  /**
   * When the claim expires, by MongoDB's clock. Heartbeats extend it.
   * Absent on claims from a 1.x scheduler without `leaseDuration`.
   */
  leaseExpiresAt?: Date;
  /** When the scheduler that runs the job last renewed its lease. */
  lastHeartbeat?: Date | null;
  /** Milliseconds between heartbeats of the scheduler that claimed the job. */
  heartbeatInterval?: number;
  /** Failed attempts. A manual retry and each success of a recurring job set it back to 0. */
  failCount: number;
  /** Error message of the last failure, at most 10,000 characters. */
  failReason?: string;
  /** Cron expression of a recurring job. */
  repeatInterval?: string;
  /** IANA timezone of the cron expression. Without one, the timezone of the server applies. */
  timezone?: string;
  /** At most one pending or processing job of a name has this key. */
  uniqueKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A stored job, which always has an `_id`.
 *
 * @template T - Type of the payload
 */
export type PersistedJob<T = unknown> = Job<T> & {
  _id: ObjectId;
};

/** Options of every method that stores jobs. */
export interface JobWriteOptions {
  /**
   * Session of the MongoClient that the scheduler uses. You start, commit and end it. Workers
   * see the jobs of a transaction after the commit.
   */
  session?: ClientSession;
}

/** Options of `deleteJob()`. */
export interface DeleteJobOptions {
  /** Delete the job only if it has this status. */
  status?: JobStatusType;
}

/** Options of `retryJob()`. */
export interface RetryJobOptions {
  /** Retry the job only if it has this status. */
  status?: JobStatusType;
}

/**
 * Options of `enqueue()`.
 *
 * @example
 * ```typescript
 * await monque.enqueue('sync-user', { userId: '123' }, {
 *   uniqueKey: 'sync-user-123',
 *   runAt: new Date(Date.now() + 5000), // Run in 5 seconds
 * });
 * ```
 */
export interface EnqueueOptions extends JobWriteOptions {
  /** A safe integer. Among due jobs with the same name, higher values run first. Defaults to 0. */
  priority?: number;
  /** Do not store the job if a pending or processing job with the same name has this key. */
  uniqueKey?: string;
  /** Earliest date of the run. Defaults to now. */
  runAt?: Date;
}

/** Options of `now()`. */
export type NowOptions = Pick<EnqueueOptions, "priority" | "session">;

/** One job of `enqueueMany()`. */
export interface EnqueueJob<T = unknown> extends Omit<EnqueueOptions, "session"> {
  name: string;
  data: T;
  job?: never;
}

/**
 * A job name with the types of its payload. Create one with `defineJob()`.
 *
 * @template Input - The payload that you enqueue
 * @template Output - The payload that the handler gets. A schema can change it
 */
export interface JobDefinition<Input = unknown, Output = Input> {
  /** Without it, every function would be a definition, because functions have a name too. */
  readonly kind: "job";
  readonly name: string;
  /** Checks the stored payload before each run. */
  readonly schema?: StandardSchemaV1<Input, Output>;
}

/**
 * The payload of a job that you add. TypeScript takes the type from the definition, or from the value
 * if you pass a name, because an intersection such as `NonNullable<T>` is its second choice.
 */
export type JobPayload<T> = NoInfer<T> | NonNullable<T>;

/**
 * The job that the handler of a definition gets.
 *
 * @example
 * ```typescript
 * const handleEmail = async ({ data }: JobOf<typeof sendEmail>) => {
 *   await emailService.send(data.to);
 * };
 * ```
 */
export type JobOf<Definition extends JobDefinition> =
  Definition extends JobDefinition<unknown, infer Output> ? PersistedJob<Output> : never;

/** One job of `enqueueMany()` with a definition instead of a name. */
export interface EnqueueDefinedJob<Definition = JobDefinition, Input = unknown> extends Omit<
  EnqueueOptions,
  "session"
> {
  job: Definition;
  data: Input;
  name?: never;
}

/** Combines each definition of a union only with its own payload. */
type DefinedJobOf<Definition> =
  Definition extends JobDefinition<infer Input, unknown>
    ? EnqueueDefinedJob<Definition, Input>
    : never;

/**
 * The jobs of one `enqueueMany()`, each with a name or a definition.
 *
 * @template Definitions - The definition of each job, in order
 */
export type EnqueueBatch<Definitions extends readonly unknown[]> = {
  readonly [Index in keyof Definitions]:
    | EnqueueJob
    | ({ job: Definitions[Index] } & DefinedJobOf<Definitions[Index]>);
};

/** How many jobs `enqueueMany()` stored, and how many already existed with their unique key. */
export interface EnqueueManyResult {
  insertedCount: number;
  deduplicatedCount: number;
}

/**
 * Options of `schedule()`.
 *
 * @example
 * ```typescript
 * await monque.schedule('0 * * * *', 'hourly-cleanup', { dir: '/tmp' }, {
 *   uniqueKey: 'hourly-cleanup-job',
 * });
 * ```
 */
export interface ScheduleOptions extends JobWriteOptions {
  /** A safe integer that applies to every run. Defaults to 0. */
  priority?: number;
  /** IANA timezone, for example `Europe/Berlin`. Defaults to the timezone of the server. */
  timezone?: string;
  /** Do not store the job if a pending or processing job with the same name has this key. */
  uniqueKey?: string;
}

/** Second argument of every job handler. */
export interface JobHandlerContext {
  /**
   * Aborts when `dispose()` reaches `shutdownTimeout` while this attempt still runs.
   * `stop()` never aborts it.
   */
  readonly signal: AbortSignal;
}

/**
 * Runs a job. The attempt fails if the handler throws or if its promise rejects.
 *
 * @template T - Type of the payload
 *
 * @example
 * ```typescript
 * const emailHandler: JobHandler<EmailJobData> = async (job, { signal }) => {
 *   await fetch("https://mail.example.com/send", {
 *     method: "POST",
 *     body: JSON.stringify(job.data),
 *     signal,
 *   });
 * };
 * ```
 */
export type JobHandler<T = unknown> = (
  job: PersistedJob<T>,
  context: JobHandlerContext,
) => Promise<void> | void;

/** Whether a page has the jobs after its cursor or the jobs before it. */
export const CursorDirection = {
  FORWARD: "forward",
  BACKWARD: "backward",
} as const;

export type CursorDirectionType = (typeof CursorDirection)[keyof typeof CursorDirection];

export const JobCursorSortField = {
  IDENTIFIER: "identifier",
  CREATED_AT: "createdAt",
  UPDATED_AT: "updatedAt",
  NEXT_RUN_AT: "nextRunAt",
} as const;

export type JobCursorSortFieldType = (typeof JobCursorSortField)[keyof typeof JobCursorSortField];

export const JobCursorSortDirection = {
  ASC: "asc",
  DESC: "desc",
} as const;

export type JobCursorSortDirectionType =
  (typeof JobCursorSortDirection)[keyof typeof JobCursorSortDirection];

/**
 * Selects jobs for a bulk operation. A job must match every property.
 *
 * @example Failed jobs that are older than a week
 * ```typescript
 * const selector: JobSelector = {
 *   status: JobStatus.FAILED,
 *   createdBefore: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
 * };
 * ```
 */
export interface JobSelector {
  name?: string;
  status?: JobStatusType | JobStatusType[];
  createdBefore?: Date;
  createdAfter?: Date;
}

export interface JobCursorFilter {
  name?: string;
  status?: JobStatusType | JobStatusType[];
  createdAtFrom?: Date;
  createdAtTo?: Date;
  updatedAtFrom?: Date;
  updatedAtTo?: Date;
  nextRunAtFrom?: Date;
  nextRunAtTo?: Date;
}

export interface JobCursorSort {
  by: JobCursorSortFieldType;
  direction: JobCursorSortDirectionType;
}

/**
 * Options of `getJobsWithCursor()`. A cursor works only with the sort that it comes from.
 *
 * @example
 * ```typescript
 * const options: CursorOptions = {
 *   limit: 50,
 *   direction: CursorDirection.FORWARD,
 *   filter: { status: JobStatus.PENDING },
 * };
 * ```
 */
export interface CursorOptions {
  /**
   * `cursor` of the page that you read last. Null starts at the first page, or at the last page if
   * `direction` is `backward`.
   */
  cursor?: string | null;
  /** Jobs per page, from 1 to 1000. Defaults to 50. */
  limit?: number;
  direction?: CursorDirectionType;
  filter?: JobCursorFilter;
  sort?: JobCursorSort;
}

/**
 * One page of jobs.
 *
 * @template T - Type of the payload
 */
export interface CursorPage<T = unknown> {
  jobs: PersistedJob<T>[];
  /** Continues in the direction of this page. Null if the page is empty. */
  cursor: string | null;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

/** A stored job without its payload. */
export type JobSummary = Omit<PersistedJob, "data">;

/** One page of job summaries. */
export type JobSummaryPage = Omit<CursorPage, "jobs"> & {
  jobs: JobSummary[];
};

/** The number of jobs per status. */
export interface QueueStats {
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  cancelled: number;
  total: number;
  /** Average time from creation to completion of the completed jobs, with waiting and retries. */
  avgTimeToCompletionMs?: number;
}

/** The worker of one job name on this scheduler, at the time of the call. */
export interface QueueViewWorkerSummary {
  /** The most jobs that the worker runs at once. */
  readonly concurrency: number;
  /** Jobs that the worker runs now. */
  readonly activeCount: number;
  /** Whether the worker or the whole scheduler is paused. */
  readonly paused?: boolean;
  /** Whether the worker checks payloads against a schema. */
  readonly hasSchema?: boolean;
  /** Attempt limit of the worker, or else of the scheduler. */
  readonly maxAttempts?: number;
  /** Base retry delay of the worker, or else of the scheduler, in milliseconds. */
  readonly baseRetryInterval?: number;
  /** Longest retry delay of the worker, or else of the scheduler, in milliseconds. */
  readonly maxBackoffDelay?: number;
}

/** The stored jobs and the local worker of one job name. */
export interface QueueViewSummary {
  readonly name: string;
  readonly hasPersistedJobs: boolean;
  /** Whether this scheduler has a worker for the name. */
  readonly hasRegisteredWorker: boolean;
  readonly stats: Readonly<QueueStats>;
  readonly worker: Readonly<QueueViewWorkerSummary> | null;
}

/** The number of changed jobs, and the jobs that `retryJobs()` could not retry. */
export interface BulkOperationResult {
  count: number;
  errors: {
    jobId: string;
    error: string;
  }[];
}
