import type {
  BulkOperationResult,
  CursorOptions,
  CursorPage,
  EnqueueBatch,
  EnqueueManyResult,
  EnqueueOptions,
  Job,
  JobDefinition,
  JobSelector,
  JobSummaryPage,
  JobWriteOptions,
  Monque,
  NowOptions,
  PersistedJob,
  ProcessingState,
  QueueStats,
  QueueViewSummary,
  ScheduleOptions,
} from "@monque/core";
import { MonqueError } from "@monque/core";
import { Injectable } from "@tsed/di";
import type { ObjectId } from "mongodb";

// oxlint-disable-next-line anti-slop/no-runtime-typeof -- A job is a name or a definition, and only this tells them apart.
const nameOf = (job: string | JobDefinition) => (typeof job === "string" ? job : job.name);

/**
 * Adds, reads and changes jobs with the scheduler of the application. Use a job definition or the full
 * job name, for example `email.send`.
 *
 * @example
 * ```typescript
 * @Service()
 * export class OrderService {
 *   constructor(@Inject(MonqueService) private readonly monque: MonqueService) {}
 *
 *   async placeOrder(orderId: string) {
 *     await this.monque.enqueue("order.process", { orderId });
 *   }
 * }
 * ```
 */
@Injectable()
export class MonqueService {
  private _monque: Monque | null = null;

  /**
   * `MonqueModule` calls this when the application starts.
   * @internal
   */
  _setMonque(monque: Monque): void {
    this._monque = monque;
  }

  /**
   * The scheduler of the application.
   * @throws {MonqueError} If the module is disabled or did not start yet
   */
  get monque(): Monque {
    if (!this._monque) {
      throw new MonqueError(
        "MonqueService is not initialized. Ensure MonqueModule is imported and enabled.",
      );
    }

    return this._monque;
  }

  /**
   * Add a job. With a `uniqueKey` that a pending or processing job already uses, it returns that job
   * unchanged.
   */
  async enqueue<T>(name: string, data: T, options?: EnqueueOptions): Promise<PersistedJob<T>>;
  async enqueue<Input>(
    job: JobDefinition<Input, unknown>,
    data: NoInfer<Input>,
    options?: EnqueueOptions,
  ): Promise<PersistedJob<Input>>;
  async enqueue(
    job: string | JobDefinition,
    data: Job["data"],
    options?: EnqueueOptions,
  ): Promise<PersistedJob> {
    return await this.monque.enqueue(nameOf(job), data, options);
  }

  /** Add several jobs with one write. */
  async enqueueMany<Definitions extends readonly unknown[]>(
    jobs: EnqueueBatch<Definitions>,
    options?: JobWriteOptions,
  ): Promise<EnqueueManyResult> {
    return await this.monque.enqueueMany(jobs, options);
  }

  /** Add a job that is due now. */
  async now<T>(name: string, data: T, options?: NowOptions): Promise<PersistedJob<T>>;
  async now<Input>(
    job: JobDefinition<Input, unknown>,
    data: NoInfer<Input>,
    options?: NowOptions,
  ): Promise<PersistedJob<Input>>;
  async now(
    job: string | JobDefinition,
    data: Job["data"],
    options?: NowOptions,
  ): Promise<PersistedJob> {
    return await this.monque.now(nameOf(job), data, options);
  }

  /**
   * Add a recurring job.
   *
   * @param cron - Cron expression with five fields, or a name such as `@daily`
   */
  async schedule<T>(
    cron: string,
    name: string,
    data: T,
    options?: ScheduleOptions,
  ): Promise<PersistedJob<T>>;
  async schedule<Input>(
    cron: string,
    job: JobDefinition<Input, unknown>,
    data: NoInfer<Input>,
    options?: ScheduleOptions,
  ): Promise<PersistedJob<Input>>;
  async schedule(
    cron: string,
    job: string | JobDefinition,
    data: Job["data"],
    options?: ScheduleOptions,
  ): Promise<PersistedJob> {
    return await this.monque.schedule(cron, nameOf(job), data, options);
  }

  /** Cancel a pending job. Returns `null` if the job does not exist. */
  async cancelJob(jobId: string): Promise<PersistedJob | null> {
    return await this.monque.cancelJob(jobId);
  }

  /** Run a failed or cancelled job again. Returns `null` if the job does not exist. */
  async retryJob(jobId: string): Promise<PersistedJob | null> {
    return await this.monque.retryJob(jobId);
  }

  /** Change the date of a pending job. Returns `null` if the job does not exist. */
  async rescheduleJob(jobId: string, runAt: Date): Promise<PersistedJob | null> {
    return await this.monque.rescheduleJob(jobId, runAt);
  }

  /**
   * Change the priority of a pending job, also for its later runs. Returns `null` if the job does not
   * exist.
   */
  async setJobPriority(jobId: string, priority: number): Promise<PersistedJob | null> {
    return await this.monque.setJobPriority(jobId, priority);
  }

  /** Delete a job. Returns `false` if the job does not exist. */
  async deleteJob(jobId: string): Promise<boolean> {
    return await this.monque.deleteJob(jobId);
  }

  /** Cancel the pending jobs that match the filter. */
  async cancelJobs(filter: JobSelector): Promise<BulkOperationResult> {
    return await this.monque.cancelJobs(filter);
  }

  /**
   * Run the failed and cancelled jobs that match the filter again. `errors` contains the jobs whose
   * unique key is in use.
   */
  async retryJobs(filter: JobSelector): Promise<BulkOperationResult> {
    return await this.monque.retryJobs(filter);
  }

  /** Delete the jobs that match the filter. */
  async deleteJobs(filter: JobSelector): Promise<BulkOperationResult> {
    return await this.monque.deleteJobs(filter);
  }

  /** Read a job. Returns `null` if the job does not exist or the ID is not valid. */
  async getJob<T>(jobId: string | ObjectId): Promise<PersistedJob<T> | null> {
    return await this.monque.getJob(jobId);
  }

  /** Read one page of jobs. Pass its `cursor` to read the next page. */
  async getJobsWithCursor<T>(options?: CursorOptions): Promise<CursorPage<T>> {
    return await this.monque.getJobsWithCursor(options);
  }

  /** Read one page of jobs without their payloads. */
  async getJobSummariesWithCursor(options?: CursorOptions): Promise<JobSummaryPage> {
    return await this.monque.getJobSummariesWithCursor(options);
  }

  /** Count the jobs of each status, for all jobs or for one name. */
  async getQueueStats(filter?: Pick<JobSelector, "name">): Promise<QueueStats> {
    return await this.monque.getQueueStats(filter);
  }

  /** Count the jobs of each name, together with the worker of this application. */
  async getQueueViewSummaries(
    filter?: Pick<JobSelector, "name">,
  ): Promise<readonly QueueViewSummary[]> {
    return await this.monque.getQueueViewSummaries(filter);
  }

  /** Claim no more jobs, for one job name or for all. Running jobs continue. */
  pause(name?: string): void {
    this.monque.pause(name);
  }

  /** Claim jobs again, for one job name or for all. */
  resume(name?: string): void {
    this.monque.resume(name);
  }

  /** Whether the scheduler, or the worker of this name, is paused. */
  isPaused(name?: string): boolean {
    return this.monque.isPaused(name);
  }

  /** The ID and the pause state of the scheduler, or of the worker of this name. */
  getProcessingState(name?: string): ProcessingState {
    return this.monque.getProcessingState(name);
  }

  /** Whether the scheduler runs. Always `false` with `disableJobProcessing`. */
  isRunning(): boolean {
    return this.monque.isRunning();
  }
}
