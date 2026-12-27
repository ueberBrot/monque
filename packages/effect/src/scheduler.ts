import type {
  CursorOptions,
  CursorPage,
  DefinedCursorOptions,
  EnqueueBatch,
  EnqueueOptions,
  JobDefinition,
  JobInput,
  JobPayload,
  JobReference,
  JobSelector,
  DeleteJobOptions,
  JobWriteOptions,
  Monque,
  MonqueError,
  RetryJobOptions,
  ScheduleOptions,
  WorkerOptions,
} from "@monque/core";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { ObjectId } from "mongodb";

import type { makeEvents } from "./events.js";
import { classifyWith, failure } from "./failure.js";
import type { makeTelemetry } from "./telemetry.js";
import { toJobHandler } from "./worker.js";
import type { Worker } from "./worker.js";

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

  type ListFailure = ReturnType<typeof failure.cursor>;

  /** Read one page of jobs. If you filter by a definition, TypeScript knows their payload. */
  function listJobs<Definition extends JobDefinition>(
    options: DefinedCursorOptions<Definition>,
  ): Effect.Effect<CursorPage<JobInput<Definition>>, ListFailure>;
  function listJobs<T = unknown>(
    options?: CursorOptions,
  ): Effect.Effect<CursorPage<T>, ListFailure>;
  function listJobs<T>(options?: CursorOptions): Effect.Effect<CursorPage<T>, ListFailure> {
    return call(async () => await monque.listJobs<T>(options), failure.cursor);
  }

  return {
    listJobs,
    /**
     * Register an Effect worker. It uses the services of the fiber that registers it, and each attempt
     * has its own scope. Disposal interrupts it after `shutdownTimeout`.
     */
    register: <T, E, R>(
      job: JobReference<unknown, T>,
      worker: Worker<T, E, R>,
      options?: WorkerOptions,
    ): Effect.Effect<void, ReturnType<typeof failure.registration>, R> =>
      Effect.contextWith((services: Context.Context<R>) =>
        control(() => {
          monque.register(job, toJobHandler(worker, services, telemetry.currentSpan), options);
        }, failure.registration),
      ),
    enqueue: <T>(job: JobReference<T>, data: JobPayload<T>, options?: EnqueueOptions) =>
      call(async () => await monque.enqueue(job, data, options), failure.enqueue),
    schedule: <T>(
      cron: string,
      job: JobReference<T>,
      data: JobPayload<T>,
      options?: ScheduleOptions,
    ) => call(async () => await monque.schedule(cron, job, data, options), failure.schedule),
    enqueueMany: <References extends readonly JobReference[]>(
      jobs: EnqueueBatch<References>,
      options?: JobWriteOptions,
    ) => call(async () => await monque.enqueueMany(jobs, options), failure.enqueue),
    cancelJob: (jobId: ObjectId | string) =>
      call(async () => await monque.cancelJob(jobId), failure.state),
    retryJob: (jobId: ObjectId | string, options?: RetryJobOptions) =>
      call(async () => await monque.retryJob(jobId, options), failure.state),
    rescheduleJob: (jobId: ObjectId | string, runAt: Date) =>
      call(async () => await monque.rescheduleJob(jobId, runAt), failure.reschedule),
    setJobPriority: (jobId: ObjectId | string, priority: number) =>
      call(async () => await monque.setJobPriority(jobId, priority), failure.priority),
    deleteJob: (jobId: ObjectId | string, options?: DeleteJobOptions) =>
      call(async () => await monque.deleteJob(jobId, options), failure.state),
    cancelJobs: (filter: JobSelector) =>
      call(async () => await monque.cancelJobs(filter), failure.query),
    retryJobs: (filter: JobSelector) =>
      call(async () => await monque.retryJobs(filter), failure.query),
    deleteJobs: (filter: JobSelector) =>
      call(async () => await monque.deleteJobs(filter), failure.query),
    getJob: <T = unknown>(id: ObjectId | string) =>
      call(async () => await monque.getJob<T>(id), failure.common),
    listJobSummaries: (options?: CursorOptions) =>
      call(async () => await monque.listJobSummaries(options), failure.cursor),
    getQueueStats: (filter?: Pick<JobSelector, "name">) =>
      call(async () => await monque.getQueueStats(filter), failure.stats),
    getQueueViewSummaries: (filter?: Pick<JobSelector, "name">) =>
      call(async () => await monque.getQueueViewSummaries(filter), failure.stats),
    start: call(async () => {
      await monque.start();
    }, failure.common),
    /** Wait for running jobs, at most `shutdownTimeout`. The scheduler can start again. */
    stop: Effect.promise(async () => {
      await monque.stop();
    }).pipe(Effect.uninterruptible),
    /** Stop for good. This also interrupts workers that outlast `shutdownTimeout`. */
    dispose: call(async () => {
      await monque.dispose();
    }, failure.common).pipe(Effect.ensuring(events.close), Effect.uninterruptible),
    pause: (job?: JobReference) =>
      control(() => {
        monque.pause(job);
      }, failure.name),
    resume: (job?: JobReference) =>
      control(() => {
        monque.resume(job);
      }, failure.name),
    isPaused: (job?: JobReference) => control(() => monque.isPaused(job), failure.name),
    isRunning: Effect.sync(() => monque.isRunning()),
    getProcessingState: (job?: JobReference) =>
      control(() => monque.getProcessingState(job), failure.name),
    /** Events from the moment that the stream runs. The stream ends after disposal. */
    events: events.stream,
  };
};
