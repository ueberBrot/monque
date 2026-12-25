import type {
  CursorOptions,
  EnqueueBatch,
  EnqueueOptions,
  Job,
  JobDefinition,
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
import * as Predicate from "effect/Predicate";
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

const toDefinition = (job: string | JobDefinition): JobDefinition =>
  Predicate.isString(job) ? { name: job } : job;

type Failure<Operation extends keyof typeof failure> = ReturnType<(typeof failure)[Operation]>;

/** A worker as an Effect. Each attempt has its own scope. */
type Worker<T, E, R> = (job: PersistedJob<T>) => Effect.Effect<void, E, R | Scope.Scope>;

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

  function enqueue<T>(
    name: string,
    data: T,
    options?: EnqueueOptions,
  ): Effect.Effect<PersistedJob<T>, Failure<"enqueue">>;
  function enqueue<Input>(
    job: JobDefinition<Input, unknown>,
    data: NoInfer<Input>,
    options?: EnqueueOptions,
  ): Effect.Effect<PersistedJob<Input>, Failure<"enqueue">>;
  function enqueue(job: string | JobDefinition, data: Job["data"], options?: EnqueueOptions) {
    const { name } = toDefinition(job);

    return call(async () => await monque.enqueue(name, data, options), failure.enqueue);
  }

  function now<T>(
    name: string,
    data: T,
    options?: NowOptions,
  ): Effect.Effect<PersistedJob<T>, Failure<"intake">>;
  function now<Input>(
    job: JobDefinition<Input, unknown>,
    data: NoInfer<Input>,
    options?: NowOptions,
  ): Effect.Effect<PersistedJob<Input>, Failure<"intake">>;
  function now(job: string | JobDefinition, data: Job["data"], options?: NowOptions) {
    const { name } = toDefinition(job);

    return call(async () => await monque.now(name, data, options), failure.intake);
  }

  function schedule<T>(
    cron: string,
    name: string,
    data: T,
    options?: ScheduleOptions,
  ): Effect.Effect<PersistedJob<T>, Failure<"schedule">>;
  function schedule<Input>(
    cron: string,
    job: JobDefinition<Input, unknown>,
    data: NoInfer<Input>,
    options?: ScheduleOptions,
  ): Effect.Effect<PersistedJob<Input>, Failure<"schedule">>;
  function schedule(
    cron: string,
    job: string | JobDefinition,
    data: Job["data"],
    options?: ScheduleOptions,
  ) {
    const { name } = toDefinition(job);

    return call(async () => await monque.schedule(cron, name, data, options), failure.schedule);
  }

  /**
   * Register an Effect worker. It uses the services of the fiber that registers it, and each
   * attempt has its own scope. Disposal interrupts it after `shutdownTimeout`.
   */
  function register<T, E, R>(
    name: string,
    worker: Worker<T, E, R>,
    options?: WorkerOptions<T>,
  ): Effect.Effect<void, Failure<"registration">, R>;
  function register<Output, E, R>(
    job: JobDefinition<unknown, Output>,
    worker: Worker<NoInfer<Output>, E, R>,
    options?: Omit<WorkerOptions, "schema">,
  ): Effect.Effect<void, Failure<"registration">, R>;
  function register<E, R>(
    job: string | JobDefinition,
    worker: Worker<unknown, E, R>,
    options?: WorkerOptions,
  ) {
    const { name, ...definition } = toDefinition(job);

    return Effect.contextWith((services: Context.Context<R>) =>
      control(() => {
        const handler = toJobHandler(worker, services, telemetry.currentSpan);
        monque.register(name, handler, { ...options, ...definition });
      }, failure.registration),
    );
  }

  return {
    enqueue,
    now,
    schedule,
    register,
    enqueueMany: <Definitions extends readonly unknown[]>(
      jobs: EnqueueBatch<Definitions>,
      options?: JobWriteOptions,
    ) => call(async () => await monque.enqueueMany(jobs, options), failure.enqueue),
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
