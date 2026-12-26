import type {
  CursorOptions,
  DefinedWorkerOptions,
  EnqueueBatch,
  EnqueueOptions,
  JobDefinition,
  JobPayload,
  JobSelector,
  DeleteJobOptions,
  JobWriteOptions,
  Monque,
  MonqueError,
  NowOptions,
  PersistedJob,
  RetryJobOptions,
  ScheduleOptions,
  WorkerOptions,
} from "@monque/core";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { ObjectId } from "mongodb";

import type { makeEvents } from "./events.js";
import { classifyWith, failure } from "./failure.js";
import type { makeTelemetry } from "./telemetry.js";
import { toJobHandler } from "./worker.js";

const control = <A, F extends MonqueError>(
  operation: () => A,
  classify: (error: Error) => F,
): Effect.Effect<A, F> => Effect.try(operation).pipe(classifyWith(classify));

/** A worker as an Effect. Each attempt has its own scope. */
type Worker<T, E, R> = (job: PersistedJob<T>) => Effect.Effect<void, E, R | Scope.Scope>;

type Registration<R> = Effect.Effect<void, ReturnType<typeof failure.registration>, R>;

/** Wrap a scheduler. Every operation is lazy and lists the errors that it can return. */
export const makeScheduler = (
  monque: Monque,
  events: ReturnType<typeof makeEvents>,
  telemetry: ReturnType<typeof makeTelemetry>,
) => {
  /** A started database call settles before the caller sees its interruption. */
  const call = <A, F extends MonqueError>(
    operation: () => Promise<A>,
    classify: (error: Error) => F,
  ): Effect.Effect<A, F> =>
    Effect.contextWith((caller: Context.Context<never>) =>
      Effect.tryPromise(async () => await telemetry.runCall(caller, operation)),
    ).pipe(classifyWith(classify), Effect.uninterruptible);

  /**
   * Register an Effect worker. It uses the services of the fiber that registers it, and each attempt
   * has its own scope. Disposal interrupts it after `shutdownTimeout`. With a job definition, only the
   * definition can have a schema.
   */
  function register<T, E, R>(
    name: string,
    worker: Worker<T, E, R>,
    options?: WorkerOptions<T>,
  ): Registration<R>;
  function register<T, E, R>(
    job: string | JobDefinition<unknown, T>,
    worker: Worker<T, E, R>,
    options?: DefinedWorkerOptions,
  ): Registration<R>;
  function register<T, E, R>(
    job: string | JobDefinition<unknown, T>,
    worker: Worker<T, E, R>,
    options?: WorkerOptions<T>,
  ): Registration<R> {
    return Effect.contextWith((services: Context.Context<R>) =>
      control(() => {
        const handler = toJobHandler(worker, services, telemetry.currentSpan);
        // SAFETY: The overloads allow a schema only together with a name, as those of core do.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript cannot match a union with the overloads.
        monque.register(job, handler, options as DefinedWorkerOptions | undefined);
      }, failure.registration),
    );
  }

  return {
    register,
    enqueue: <T>(
      job: string | JobDefinition<T, unknown>,
      data: JobPayload<T>,
      options?: EnqueueOptions,
    ) => call(async () => await monque.enqueue<T>(job, data, options), failure.enqueue),
    now: <T>(job: string | JobDefinition<T, unknown>, data: JobPayload<T>, options?: NowOptions) =>
      call(async () => await monque.now<T>(job, data, options), failure.intake),
    schedule: <T>(
      cron: string,
      job: string | JobDefinition<T, unknown>,
      data: JobPayload<T>,
      options?: ScheduleOptions,
    ) => call(async () => await monque.schedule<T>(cron, job, data, options), failure.schedule),
    enqueueMany: <Definitions extends readonly unknown[]>(
      jobs: EnqueueBatch<Definitions>,
      options?: JobWriteOptions,
    ) => call(async () => await monque.enqueueMany(jobs, options), failure.enqueue),
    cancelJob: (jobId: string) => call(async () => await monque.cancelJob(jobId), failure.state),
    retryJob: (jobId: string, options?: RetryJobOptions) =>
      call(async () => await monque.retryJob(jobId, options), failure.state),
    rescheduleJob: (jobId: string, runAt: Date) =>
      call(async () => await monque.rescheduleJob(jobId, runAt), failure.reschedule),
    setJobPriority: (jobId: string, priority: number) =>
      call(async () => await monque.setJobPriority(jobId, priority), failure.priority),
    deleteJob: (jobId: string, options?: DeleteJobOptions) =>
      call(async () => await monque.deleteJob(jobId, options), failure.state),
    cancelJobs: (filter: JobSelector) =>
      call(async () => await monque.cancelJobs(filter), failure.query),
    retryJobs: (filter: JobSelector) =>
      call(async () => await monque.retryJobs(filter), failure.query),
    deleteJobs: (filter: JobSelector) =>
      call(async () => await monque.deleteJobs(filter), failure.query),
    getJob: <T = unknown>(id: ObjectId | string) =>
      call(async () => await monque.getJob<T>(id), failure.common),
    getJobsWithCursor: <T = unknown>(options?: CursorOptions) =>
      call(async () => await monque.getJobsWithCursor<T>(options), failure.cursor),
    getJobSummariesWithCursor: (options?: CursorOptions) =>
      call(async () => await monque.getJobSummariesWithCursor(options), failure.cursor),
    getQueueStats: (filter?: Pick<JobSelector, "name">) =>
      call(async () => await monque.getQueueStats(filter), failure.stats),
    getQueueViewSummaries: (filter?: Pick<JobSelector, "name">) =>
      call(async () => await monque.getQueueViewSummaries(filter), failure.stats),
    start: control(() => {
      monque.start();
    }, failure.common),
    /** Wait for running jobs, at most `shutdownTimeout`. The scheduler can start again. */
    stop: Effect.promise(async () => {
      await monque.stop();
    }).pipe(Effect.uninterruptible),
    /** Stop for good. This also interrupts workers that outlast `shutdownTimeout`. */
    dispose: call(async () => {
      await monque.dispose();
    }, failure.common).pipe(Effect.ensuring(events.close), Effect.uninterruptible),
    pause: (name?: string) =>
      control(() => {
        monque.pause(name);
      }, failure.name),
    resume: (name?: string) =>
      control(() => {
        monque.resume(name);
      }, failure.name),
    isPaused: (name?: string) => control(() => monque.isPaused(name), failure.name),
    isRunning: Effect.sync(() => monque.isRunning()),
    getProcessingState: (name?: string) =>
      control(() => monque.getProcessingState(name), failure.name),
    /** Events from the moment that the stream runs. The stream ends after disposal. */
    events: events.stream,
  };
};
