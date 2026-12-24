import type {
  CursorOptions,
  EnqueueJob,
  EnqueueOptions,
  JobSelector,
  JobWriteOptions,
  Monque,
  MonqueError,
  NowOptions,
  PersistedJob,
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

  return {
    enqueue: <T>(name: string, data: T, options?: EnqueueOptions) =>
      call(async () => await monque.enqueue(name, data, options), failure.enqueue),
    enqueueMany: (jobs: readonly EnqueueJob[], options?: JobWriteOptions) =>
      call(async () => await monque.enqueueMany(jobs, options), failure.enqueue),
    now: <T>(name: string, data: T, options?: NowOptions) =>
      call(async () => await monque.now(name, data, options), failure.intake),
    schedule: <T>(cron: string, name: string, data: T, options?: ScheduleOptions) =>
      call(async () => await monque.schedule(cron, name, data, options), failure.schedule),
    cancelJob: (jobId: string) => call(async () => await monque.cancelJob(jobId), failure.state),
    retryJob: (jobId: string) => call(async () => await monque.retryJob(jobId), failure.state),
    rescheduleJob: (jobId: string, runAt: Date) =>
      call(async () => await monque.rescheduleJob(jobId, runAt), failure.state),
    setJobPriority: (jobId: string, priority: number) =>
      call(async () => await monque.setJobPriority(jobId, priority), failure.priority),
    deleteJob: (jobId: string) => call(async () => await monque.deleteJob(jobId), failure.base),
    cancelJobs: (filter: JobSelector) =>
      call(async () => await monque.cancelJobs(filter), failure.bulk),
    retryJobs: (filter: JobSelector) =>
      call(async () => await monque.retryJobs(filter), failure.bulk),
    deleteJobs: (filter: JobSelector) =>
      call(async () => await monque.deleteJobs(filter), failure.bulk),
    getJob: <T = unknown>(id: ObjectId | string) =>
      call(async () => await monque.getJob<T>(id), failure.connection),
    getJobsWithCursor: <T = unknown>(options?: CursorOptions) =>
      call(async () => await monque.getJobsWithCursor<T>(options), failure.cursor),
    getJobSummariesWithCursor: (options?: CursorOptions) =>
      call(async () => await monque.getJobSummariesWithCursor(options), failure.cursor),
    getQueueStats: (filter?: Pick<JobSelector, "name">) =>
      call(async () => await monque.getQueueStats(filter), failure.stats),
    getQueueViewSummaries: (filter?: Pick<JobSelector, "name">) =>
      call(async () => await monque.getQueueViewSummaries(filter), failure.stats),
    /**
     * Register an Effect worker. It uses the services of the fiber that registers it, and each
     * attempt has its own scope. Disposal interrupts it after `shutdownTimeout`.
     */
    register: <T, E, R>(
      name: string,
      handler: (job: PersistedJob<T>) => Effect.Effect<void, E, R | Scope.Scope>,
      options?: WorkerOptions<T>,
    ) =>
      Effect.contextWith((services: Context.Context<R>) =>
        control(() => {
          monque.register(name, toJobHandler(handler, services, telemetry.currentSpan), options);
        }, failure.registration),
      ),
    start: control(() => {
      monque.start();
    }, failure.connection),
    /** Wait for running jobs, at most `shutdownTimeout`. The scheduler can start again. */
    stop: Effect.promise(async () => {
      await monque.stop();
    }).pipe(Effect.uninterruptible),
    /** Stop for good. This also interrupts workers that outlast `shutdownTimeout`. */
    dispose: call(async () => {
      await monque.dispose();
    }, failure.connection).pipe(Effect.ensuring(events.close), Effect.uninterruptible),
    pause: (name?: string) =>
      control(() => {
        monque.pause(name);
      }, failure.name),
    resume: (name?: string) =>
      control(() => {
        monque.resume(name);
      }, failure.name),
    isPaused: (name?: string) => control(() => monque.isPaused(name), failure.name),
    isHealthy: Effect.sync(() => monque.isHealthy()),
    getProcessingState: (name?: string) =>
      control(() => monque.getProcessingState(name), failure.name),
    /** Events from the moment that the stream runs. The stream ends after disposal. */
    events: events.stream,
  };
};
