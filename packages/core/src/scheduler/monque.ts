import { EventEmitter } from "node:events";
import type { ClientSession, Collection, Db, ObjectId } from "mongodb";

import { reportError } from "@/events";
import type { EmitEvent, MonqueEventMap } from "@/events";
import type {
  BulkOperationResult,
  CursorOptions,
  CursorPage,
  DefinedCursorOptions,
  EnqueueBatch,
  EnqueueManyResult,
  EnqueueOptions,
  JobDefinition,
  JobHandler,
  JobInput,
  JobPayload,
  JobReference,
  JobSelector,
  JobSummaryPage,
  DeleteJobOptions,
  JobWriteOptions,
  Job,
  RetryJobOptions,
  QueueStats,
  QueueViewSummary,
  ScheduleOptions,
} from "@/jobs";
import { MonqueError, SchedulerStateError, toConnectionError } from "@/shared";

import { nameOf, toDefinition } from "./define-job.js";
import { parseSelector } from "./job-filter.js";
import type { ResolvedMonqueOptions } from "./options.js";
import { resolveOptions } from "./options.js";
import { CursorListing } from "./services/cursor-listing.js";
import { jobIndexes } from "./services/job-indexes.js";
import { JobIntake } from "./services/job-intake.js";
import { JobManager } from "./services/job-manager.js";
import { JobOwnership } from "./services/job-ownership.js";
import { JobQueryService } from "./services/job-query.js";
import { makeOperationObserver } from "./services/operation-telemetry.js";
import type { ObserveOperation } from "./services/operation-telemetry.js";
import type { NotifyPendingJob } from "./services/pending-notification-router.js";
import { Processing } from "./services/processing.js";
import { WorkerAdmission } from "./services/worker-admission.js";
import { systemClock, systemRandom } from "./system-clock.js";
import type { MonqueClock, MonqueOptions, ProcessingState, WorkerOptions } from "./types.js";

/** Published together after initialization succeeds. */
interface Initialized {
  readonly processing: Processing;
  readonly intake: JobIntake;
  readonly queries: JobQueryService;
  readonly listing: CursorListing;
  readonly manager: JobManager;
}

/**
 * Job scheduler that stores its jobs in MongoDB.
 *
 * Several schedulers can share one collection. A job runs again after a failure or a crash, so
 * handlers must tolerate repeated side effects.
 *
 * @example
 * ```typescript
 * import { defineJob, Monque } from '@monque/core';
 * import { MongoClient } from 'mongodb';
 *
 * const client = await MongoClient.connect('mongodb://localhost:27017');
 * const monque = new Monque(client.db('myapp'));
 *
 * const sendEmail = defineJob<{ to: string }>('send-email');
 *
 * monque.register(sendEmail, async (job) => {
 *   await emailService.send(job.data.to);
 * });
 *
 * monque.on('job:fail', ({ job, error, willRetry }) => {
 *   logger.error(`Job ${job.name} failed`, { error, willRetry });
 * });
 *
 * await monque.start();
 * await monque.enqueue(sendEmail, { to: 'user@example.com' });
 *
 * process.once('SIGTERM', async () => {
 *   await monque.dispose();
 *   await client.close();
 * });
 * ```
 */
// oxlint-disable-next-line unicorn/prefer-event-target -- Monque publicly exposes Node EventEmitter methods and synchronous listener delivery.
export class Monque extends EventEmitter {
  private readonly db: Db;
  private readonly options: ResolvedMonqueOptions;
  readonly #admission: WorkerAdmission;
  readonly #clock: MonqueClock;
  readonly #random: () => number;
  readonly #observe: ObserveOperation;
  #initialized: Initialized | null = null;
  #initialization: Promise<Initialized> | null = null;
  /** Tells a `start()` that waited for the initialization whether a `stop()` came after it. */
  #stopCount = 0;
  #disposal: Promise<void> | null = null;
  readonly #stops = new Set<Promise<unknown>>();
  readonly #pendingPromises = new Set<Promise<unknown>>();
  /**
   * @param db - Database of the jobs. Its writes must be acknowledged, so `w: 0` does not work
   * @throws {MonqueError} If the write concern is `w: 0`, or if an option is out of range
   */
  constructor(db: Db, options: MonqueOptions = {}) {
    super();

    if (db.writeConcern?.w === 0) {
      throw new MonqueError(
        "Monque needs acknowledged writes, but the write concern of its database is `w: 0`. " +
          'Pass another one, for example `client.db(name, { writeConcern: { w: "majority" } })`.',
      );
    }

    this.setMaxListeners(20);
    this.db = db;
    this.#clock = options.clock ?? systemClock;
    this.#random = options.random ?? systemRandom;
    this.#observe = makeOperationObserver(options.instrumentation, this.#clock);
    this.options = resolveOptions(options);
    this.#admission = new WorkerAdmission(this.options);
  }
  /**
   * Create the indexes and recover jobs with an expired lease. `start()` and the first method that
   * uses the database also do this. Call it yourself to find a problem with the database early, or
   * before you add the first job in a transaction.
   *
   * @throws {ConnectionError} If MongoDB fails
   * @throws {SchedulerStateError} If the scheduler is disposed, or if an active scheduler has the
   * same `schedulerInstanceId`
   */
  async initialize(): Promise<void> {
    await this.#prepare();
  }
  async #prepare(): Promise<Initialized> {
    this.#assertLive();

    const initialized =
      this.#initialized ?? (await (this.#initialization ?? this.#initializeOnce()));

    // `dispose()` can come between the end of the initialization and this line.
    this.#assertLive();

    return initialized;
  }
  /** Calls at the same time share this promise. After a failure, the next call tries again. */
  async #initializeOnce(): Promise<Initialized> {
    const completion: PromiseWithResolvers<Initialized> = Promise.withResolvers();
    this.#initialization = completion.promise;
    // Publish it before the instrumentation can call `dispose()`, which waits for it.
    completion.resolve(this.#connect());

    try {
      return await completion.promise;
    } finally {
      this.#initialization = null;
    }
  }
  async #connect(): Promise<Initialized> {
    try {
      const collection = this.db.collection(this.options.collectionName);

      if (!this.options.skipIndexCreation) {
        await collection.createIndexes(jobIndexes(this.options.jobRetention));
      }

      const services = this.#createServices(collection);
      await services.processing.prepare();
      this.#assertLive();
      this.#initialized = services;

      return services;
    } catch (error) {
      if (error instanceof SchedulerStateError) {
        throw error;
      }

      throw toConnectionError("initialize Monque", error);
    }
  }
  #createServices(collection: Collection): Initialized {
    const emit: EmitEvent = (event, payload) => this.emit(event, payload);

    const shared = {
      collection,
      emit,
      options: this.options,
      clock: this.#clock,
      observe: this.#observe,
    };

    const queries = new JobQueryService({
      ...shared,
      workerSummaries: (name) => this.#admission.workerSummaries(name),
    });

    const processing = new Processing({
      ...shared,
      admission: this.#admission,
      ownership: new JobOwnership({ ...shared, random: this.#random }),
    });

    const notifyPendingJob: NotifyPendingJob = (name, nextRunAt) => {
      processing.notifyPendingJob(name, nextRunAt);
    };

    return {
      processing,
      queries,
      intake: new JobIntake({ ...shared, notifyPendingJob }),
      listing: new CursorListing(collection),
      manager: new JobManager({
        ...shared,
        notifyPendingJob,
        clearStatsCache: () => {
          queries.clearStatsCache();
        },
      }),
    };
  }
  #assertLive(): void {
    if (this.#disposal) {
      throw new SchedulerStateError("Monque is disposed. Create a new instance.");
    }
  }
  /** Run an operation that `dispose()` waits for. The first one initializes the scheduler. */
  async #run<A>(
    operation: (initialized: Initialized) => Promise<A>,
    session?: ClientSession,
  ): Promise<A> {
    this.#assertLive();

    if (!this.#initialized && session?.inTransaction() === true) {
      throw new SchedulerStateError(
        "Monque not initialized. Call initialize() before the transaction, because it creates indexes.",
      );
    }

    const pending = this.#initialized ? operation(this.#initialized) : this.#runFirst(operation);

    this.#pendingPromises.add(pending);

    try {
      return await pending;
    } finally {
      this.#pendingPromises.delete(pending);
    }
  }
  async #runFirst<A>(operation: (initialized: Initialized) => Promise<A>): Promise<A> {
    return await operation(await this.#prepare());
  }
  /**
   * Store a job that runs once, now or at `runAt`.
   *
   * If a pending or processing job has the same name and `uniqueKey`, no job is stored and the
   * result is the existing one. The key is free again when that job ends.
   *
   * @template T - Type of the payload, which can be any value that MongoDB stores
   * @param job - A definition or a name. It selects the worker that runs the job
   * @returns The stored job, or the one that holds the unique key
   * @throws {InvalidJobIdentifierError} If the name or the `uniqueKey` is not valid
   * @throws {InvalidJobPriorityError} If `priority` is not a safe integer
   * @throws {MonqueError} If `runAt` is not a valid date
   * @throws {PayloadTooLargeError} If the payload is larger than `maxPayloadSize`
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   *
   * @example Run once in an hour
   * ```typescript
   * await monque.enqueue('reminder', { message: 'Check in!' }, {
   *   runAt: new Date(Date.now() + 60 * 60 * 1000),
   * });
   * ```
   *
   * @example Prevent duplicates
   * ```typescript
   * await monque.enqueue('sync-user', { userId: '123' }, { uniqueKey: 'sync-user-123' });
   * ```
   */
  async enqueue<T>(
    job: JobReference<T>,
    data: JobPayload<T>,
    options: EnqueueOptions = {},
  ): Promise<Job<T>> {
    return await this.#run(
      async ({ intake }) => await intake.enqueue(toDefinition(job).name, data, options),
      options.session,
    );
  }
  /**
   * Store many jobs with one command. Each job can have its own `runAt`, `priority` and
   * `uniqueKey`. An invalid job rejects the whole batch before anything is written.
   *
   * A write that fails can leave some of the jobs stored, and `ConnectionError.cause` then has the
   * partial result of the driver. Use unique keys if you repeat a batch, or pass a session to write
   * all jobs in a transaction. Inside a transaction the errors of the driver stay as they are.
   *
   * @example
   * ```typescript
   * await monque.enqueueMany([
   *   { job: sendEmail, data: { to: 'user@example.com' } },
   *   { job: syncUser, data: { userId: '123' }, priority: 5 },
   * ]);
   * ```
   */
  async enqueueMany<References extends readonly JobReference[]>(
    jobs: EnqueueBatch<References>,
    options: JobWriteOptions = {},
  ): Promise<EnqueueManyResult> {
    return await this.#run(
      async ({ intake }) => await intake.enqueueMany(jobs, options),
      options.session,
    );
  }
  /**
   * Store a recurring job. After each successful run it becomes pending again, with the next date
   * of the cron expression.
   *
   * A `uniqueKey` prevents a second job when the application schedules it again after a restart.
   * The result is then the existing job, with its old cron expression and payload.
   *
   * @template T - Type of the payload, which can be any value that MongoDB stores
   * @param cron - Five fields (minute, hour, day of month, month, day of week), or an expression
   * such as `@daily`. The dates use `timezone`, or else the timezone of the server
   * @param job - A definition or a name. It selects the worker that runs the job
   * @returns The stored job, or the one that holds the unique key
   * @throws {InvalidJobIdentifierError} If the name or the `uniqueKey` is not valid
   * @throws {InvalidCronError} If the cron expression or the timezone is not valid
   * @throws {InvalidJobPriorityError} If `priority` is not a safe integer
   * @throws {PayloadTooLargeError} If the payload is larger than `maxPayloadSize`
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   *
   * @example Every day at 9:00 in Berlin
   * ```typescript
   * await monque.schedule('0 9 * * *', 'daily-report', { type: 'sales' }, {
   *   timezone: 'Europe/Berlin',
   *   uniqueKey: 'daily-report-sales',
   * });
   * ```
   */
  async schedule<T>(
    cron: string,
    job: JobReference<T>,
    data: JobPayload<T>,
    options: ScheduleOptions = {},
  ): Promise<Job<T>> {
    return await this.#run(
      async ({ intake }) => await intake.schedule(cron, toDefinition(job).name, data, options),
      options.session,
    );
  }
  /**
   * Cancel a pending job and emit `job:cancelled`. A cancelled job stays as it is.
   *
   * @returns The cancelled job, or null if no job has this ID
   * @throws {JobStateError} If the job is processing, completed or failed
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   */
  async cancelJob(jobId: ObjectId | string): Promise<Job | null> {
    return await this.#run(async ({ manager }) => await manager.cancelJob(jobId));
  }
  /**
   * Run a failed or cancelled job again now, with a failure count of zero. Emits `job:retried`.
   *
   * @returns The pending job, or null if no job has this ID
   * @throws {JobStateError} If the job is not failed or cancelled, if you pass a `status` and the
   * job has another one, or if another pending or processing job has the same unique key
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   */
  async retryJob(jobId: ObjectId | string, options?: RetryJobOptions): Promise<Job | null> {
    return await this.#run(async ({ manager }) => await manager.retryJob(jobId, options));
  }
  /**
   * Change the date on which a pending job runs.
   *
   * @returns The changed job, or null if no job has this ID
   * @throws {MonqueError} If `runAt` is not a valid date
   * @throws {JobStateError} If the job is not pending
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   *
   * @example Run in an hour
   * ```typescript
   * await monque.rescheduleJob(jobId, new Date(Date.now() + 60 * 60 * 1000));
   * ```
   */
  async rescheduleJob(jobId: ObjectId | string, runAt: Date): Promise<Job | null> {
    return await this.#run(async ({ manager }) => await manager.rescheduleJob(jobId, runAt));
  }
  /**
   * Change the priority of a pending job. Its date stays the same, and a recurring job keeps the
   * new priority.
   *
   * Claims that start later use the new priority. A scheduler can already have selected up to 100
   * jobs, and these run first.
   *
   * @param priority - A safe integer. Among due jobs with the same name, higher values run first
   * @returns The changed job, or null if no job has this ID
   * @throws {InvalidJobPriorityError} If `priority` is not a safe integer
   * @throws {JobStateError} If the job is not pending, for example because a worker just claimed it
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   */
  async setJobPriority(jobId: ObjectId | string, priority: number): Promise<Job | null> {
    return await this.#run(async ({ manager }) => await manager.setJobPriority(jobId, priority));
  }
  /**
   * Delete a job in any status and emit `job:deleted`. A handler that runs the job continues.
   *
   * @returns Whether a job had this ID
   * @throws {JobStateError} If you pass a `status` and the job has another one
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   */
  async deleteJob(jobId: ObjectId | string, options?: DeleteJobOptions): Promise<boolean> {
    return await this.#run(async ({ manager }) => await manager.deleteJob(jobId, options));
  }
  /**
   * Cancel every pending job that matches the filter, and emit one `jobs:cancelled` event with the
   * count. Jobs in another status stay as they are.
   *
   * @returns The number of cancelled jobs. `errors` is always empty
   * @throws {InvalidJobQueryError} If the filter is not valid
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   *
   * @example
   * ```typescript
   * const { count } = await monque.cancelJobs({ name: 'send-email' });
   * ```
   */
  async cancelJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const selector = parseSelector(filter);

    return await this.#run(async ({ manager }) => await manager.cancelJobs(selector));
  }
  /**
   * Retry every failed or cancelled job that matches the filter, and emit one `jobs:retried` event
   * with the count. Jobs in another status stay as they are.
   *
   * The jobs become due at random times within 30 seconds, so that they do not all run at once.
   *
   * @returns The number of retried jobs, and an error for each job whose unique key belongs to
   * another pending or processing job
   * @throws {InvalidJobQueryError} If the filter is not valid
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If a database command fails. Some
   * jobs can already be pending then
   *
   * @example
   * ```typescript
   * const { count, errors } = await monque.retryJobs({ status: 'failed' });
   * ```
   */
  async retryJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const selector = parseSelector(filter);

    return await this.#run(async ({ manager }) => await manager.retryJobs(selector));
  }
  /**
   * Delete every job that matches the filter, in any status, and emit one `jobs:deleted` event with
   * the count. An empty filter deletes all jobs.
   *
   * @returns The number of deleted jobs. `errors` is always empty
   * @throws {InvalidJobQueryError} If the filter is not valid
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the write fails
   *
   * @example Delete completed jobs that are older than a week
   * ```typescript
   * await monque.deleteJobs({
   *   status: 'completed',
   *   createdBefore: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
   * });
   * ```
   */
  async deleteJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const selector = parseSelector(filter);

    return await this.#run(async ({ manager }) => await manager.deleteJobs(selector));
  }
  /**
   * Read one job.
   *
   * @template T - Expected type of the payload. Monque does not check it
   * @param id - An ObjectId or its hexadecimal string
   * @returns The job, or null if no job has this ID or the ID is not valid
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the read fails
   */
  async getJob<T = unknown>(id: ObjectId | string): Promise<Job<T> | null> {
    return await this.#run(async ({ queries }) => await queries.getJob<T>(id));
  }
  /**
   * Read one page of jobs. If you filter by a definition, TypeScript knows their payload. Pass the
   * `cursor` of a page, with the same filter and sort, to get the next one.
   *
   * @template T - Expected type of the payload. Monque does not check it
   * @throws {InvalidCursorError} If the cursor is malformed or belongs to another sort
   * @throws {InvalidJobQueryError} If the limit, the filter or the sort is not valid
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the read fails
   *
   * @example Read all pending jobs
   * ```typescript
   * const query = { filter: { name: sendEmail, status: 'pending' as const }, limit: 100 };
   * let page = await monque.listJobs(query);
   * const receivers = page.jobs.map((job) => job.data.to);
   *
   * while (page.hasNextPage) {
   *   page = await monque.listJobs({ ...query, cursor: page.cursor });
   *   receivers.push(...page.jobs.map((job) => job.data.to));
   * }
   * ```
   */
  async listJobs<Definition extends JobDefinition>(
    options: DefinedCursorOptions<Definition>,
  ): Promise<CursorPage<JobInput<Definition>>>;
  async listJobs<T = unknown>(options?: CursorOptions): Promise<CursorPage<T>>;
  async listJobs<T>(options: CursorOptions = {}): Promise<CursorPage<T>> {
    return await this.#run(async ({ listing }) => await listing.listJobs<T>(options));
  }
  /** Like `listJobs()`, but without reading the payloads. Both accept the same cursors. */
  async listJobSummaries(options: CursorOptions = {}): Promise<JobSummaryPage> {
    return await this.#run(async ({ listing }) => await listing.listJobSummaries(options));
  }
  /**
   * Count the jobs per status, of all names or of one.
   *
   * The result can be up to `statsCacheTtl` old. Job actions on this scheduler, such as a retry,
   * clear the cache.
   *
   * @throws {InvalidJobQueryError} If the filter is not valid
   * @throws {AggregationTimeoutError} If MongoDB needs more than 30 seconds
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the read fails
   *
   * @example
   * ```typescript
   * const { pending, failed } = await monque.getQueueStats({ name: 'send-email' });
   * ```
   */
  async getQueueStats(filter?: Pick<JobSelector, "name">): Promise<QueueStats> {
    return await this.#run(async ({ queries }) => await queries.getQueueStats(filter));
  }
  /**
   * Summarize the jobs and the local worker of each job name, sorted by name. The result has every
   * name with stored jobs or with a worker on this scheduler.
   *
   * @param filter - Limits the result to one job name
   * @throws {InvalidJobQueryError} If the filter is not valid
   * @throws {AggregationTimeoutError} If MongoDB needs more than 30 seconds
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {ConnectionError} If the read fails
   *
   * @example
   * ```typescript
   * for (const { name, stats, worker } of await monque.getQueueViewSummaries()) {
   *   console.log(name, stats.total, worker?.activeCount ?? 0);
   * }
   * ```
   */
  async getQueueViewSummaries(
    filter?: Pick<JobSelector, "name">,
  ): Promise<readonly QueueViewSummary[]> {
    return await this.#run(async ({ queries }) => await queries.getQueueViewSummaries(filter));
  }
  /**
   * Register the worker that runs the jobs with this name, before or after `start()`. The definition
   * gives the handler the type of the payload, and its schema checks each payload before a run.
   *
   * If the handler throws, the job runs again after an exponential delay, until it reaches
   * `maxAttempts`. Throw a `NonRetryableError` to fail the job at once.
   *
   * @template T - Type of `job.data`
   * @param job - A definition or a name
   * @param handler - Gets the job and a context with a `signal`. `dispose()` aborts the signal if
   * the handler still runs after `shutdownTimeout`
   * @param options - Concurrency and retry options of this worker. Omitted values come from the
   * scheduler options
   * @throws {SchedulerStateError} If the scheduler is disposed
   * @throws {InvalidJobIdentifierError} If the name is not valid
   * @throws {WorkerRegistrationError} If the name has a worker and `replace` is not `true`
   *
   * @example
   * ```typescript
   * const processVideo = defineJob<{ videoId: string }>('process-video');
   *
   * monque.register(
   *   processVideo,
   *   async (job, { signal }) => {
   *     await videoProcessor.transcode(job.data.videoId, { signal });
   *   },
   *   { concurrency: 2, maxAttempts: 3 },
   * );
   * ```
   */
  register<T>(
    job: JobReference<unknown, T>,
    handler: JobHandler<T>,
    options: WorkerOptions = {},
  ): void {
    this.#assertLive();
    const { name, schema } = toDefinition(job);
    this.#admission.register(name, handler, options, schema);
    this.#initialized?.processing.notifyPendingJob(name);
  }
  /**
   * Stop claiming jobs on this scheduler, for one job name or for all. Running jobs continue.
   *
   * @throws {SchedulerStateError} If the scheduler is disposed
   */
  pause(job?: JobReference): void {
    this.#assertLive();
    this.#admission.pause(nameOf(job));
  }
  /**
   * Claim jobs again. Without a name, workers that were paused by name stay paused.
   *
   * @throws {SchedulerStateError} If the scheduler is disposed
   */
  resume(job?: JobReference): void {
    this.#assertLive();
    const name = nameOf(job);
    this.#admission.resume(name);
    this.#initialized?.processing.notifyPendingJob(name);
  }
  /** Whether this scheduler, or the named worker on it, is paused. */
  isPaused(job?: JobReference): boolean {
    return this.#admission.isPaused(nameOf(job));
  }
  /** Read the ID and the pause state of this scheduler, or of the named worker on it. */
  getProcessingState(job?: JobReference): ProcessingState {
    return this.#admission.processingState(nameOf(job));
  }
  /**
   * Claim jobs and run them until `stop()` or `dispose()`. A second call does nothing.
   *
   * The first call also initializes the scheduler, see `initialize()`. If you call `stop()` in the
   * meantime, the scheduler does not start, and the promise still resolves.
   *
   * @throws {ConnectionError} If MongoDB fails during the initialization
   * @throws {SchedulerStateError} If the scheduler is disposed, or if an active scheduler has the
   * same `schedulerInstanceId`
   */
  async start(): Promise<void> {
    this.#assertLive();

    if (this.#initialized) {
      this.#initialized.processing.start();

      return;
    }

    const stopCount = this.#stopCount;
    const { processing } = await this.#prepare();

    if (stopCount === this.#stopCount) {
      processing.start();
    }
  }
  /**
   * Stop claiming jobs, and wait for open claims and running jobs, at most for `shutdownTimeout`. Call
   * `start()` to continue.
   *
   * If jobs still run after the timeout, the scheduler emits `scheduler:error` with a
   * `ShutdownTimeoutError` that lists them. They keep running and keep their leases, and only
   * `dispose()` aborts them. If you start the scheduler again before the promise settles, `stop()`
   * does not wait for new jobs.
   *
   * @example Pause processing during maintenance
   * ```typescript
   * await monque.stop();
   * await runMaintenance();
   * await monque.start();
   * ```
   */
  async stop(): Promise<void> {
    await this.#stopProcessing();
  }
  async #stopProcessing(): Promise<void> {
    this.#stopCount += 1;

    if (!this.#initialized) {
      await Promise.allSettled([this.#initialization]);

      return;
    }

    const { processing, queries } = this.#initialized;
    // An earlier stop can still wait for its jobs.
    const stopping = Promise.all([...this.#stops, processing.stop()]);
    queries.clearStatsCache();

    this.#stops.add(stopping);

    try {
      await stopping;
    } finally {
      this.#stops.delete(stopping);
    }
  }
  /**
   * Close the scheduler for good. From this call on, every other database method fails. Repeated
   * calls return the same promise.
   *
   * It stops like `stop()`. After `shutdownTimeout` it aborts the `signal` of every handler that
   * still runs. Then it waits for these handlers and for started writes, so a handler that ignores
   * its signal delays it. A handler and an overridden `stop()` must not await it. Side effects of an
   * aborted handler can still finish. The MongoDB connection of the application stays open.
   */
  // oxlint-disable-next-line typescript/promise-function-async -- An async method would wrap the shared disposal Promise and lose identity.
  dispose(): Promise<void> {
    if (this.#disposal) {
      return this.#disposal;
    }

    const completion: PromiseWithResolvers<void> = Promise.withResolvers();
    this.#disposal = completion.promise;
    // Publish completion before stop listeners can reenter disposal.
    completion.resolve(this.#finishDisposal());

    return this.#disposal;
  }
  async #finishDisposal(): Promise<void> {
    // A subclass can override `stop()` with a method that throws at once.
    const callStop = async () => {
      await this.stop();
    };

    const stopping = callStop();
    // Such a method can also fail, or wait for the handlers before it stops the processing.
    const processingStopped = this.#stopProcessing();
    const stops = Promise.allSettled([stopping, processingStopped]);
    await Promise.allSettled([this.#initialization, processingStopped]);
    const initialized = this.#initialized;
    initialized?.processing.abortRunning();
    // Keep admitted reads and writes alive until their native results settle.
    await Promise.allSettled(this.#pendingPromises);
    await initialized?.processing.dispose();
    // Only a failed stop rejects the disposal, and it must not skip the steps above.
    await stops;
    await Promise.all([stopping, processingStopped]);
  }
  /**
   * Whether the scheduler is started. It does not ask MongoDB, so ping the database in your health
   * check too.
   *
   * @example
   * ```typescript
   * app.get('/health', async (req, res) => {
   *   try {
   *     await db.command({ ping: 1 });
   *     res.sendStatus(monque.isRunning() ? 200 : 503);
   *   } catch {
   *     res.sendStatus(503);
   *   }
   * });
   * ```
   */
  isRunning(): boolean {
    return this.#initialized?.processing.running === true;
  }
  /**
   * If a listener throws or its promise rejects, `scheduler:error` reports the error. The other
   * listeners still run, and the operation or the job that emits the event does not fail. If nobody
   * listens to `scheduler:error`, or this listener fails too, the error becomes an uncaught exception.
   */
  override emit<K extends keyof MonqueEventMap>(event: K, payload: MonqueEventMap[K]): boolean {
    const listeners = this.rawListeners(event);

    for (const listener of listeners) {
      void this.#deliver(event, payload, listener);
    }

    return listeners.length > 0;
  }
  /** The listener runs, and the error that it throws is reported, before this method returns. */
  async #deliver<K extends keyof MonqueEventMap>(
    event: K,
    payload: MonqueEventMap[K],
    listener: ReturnType<EventEmitter["rawListeners"]>[number],
  ): Promise<void> {
    try {
      await listener.call(this, payload);
    } catch (error) {
      if (event !== "scheduler:error" && this.listenerCount("scheduler:error") > 0) {
        reportError(this.emit.bind(this), error);
      } else {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  }
  override on<K extends keyof MonqueEventMap>(
    event: K,
    listener: (payload: MonqueEventMap[K]) => void,
  ): this {
    return super.on(event, listener);
  }
  override once<K extends keyof MonqueEventMap>(
    event: K,
    listener: (payload: MonqueEventMap[K]) => void,
  ): this {
    return super.once(event, listener);
  }
  override off<K extends keyof MonqueEventMap>(
    event: K,
    listener: (payload: MonqueEventMap[K]) => void,
  ): this {
    return super.off(event, listener);
  }
}
