import type {
  BulkOperationResult,
  CursorOptions,
  CursorPage,
  DefinedCursorOptions,
  EnqueueBatch,
  EnqueueManyResult,
  EnqueueOptions,
  JobDefinition,
  JobInput,
  JobPayload,
  JobReference,
  JobSelector,
  JobSummaryPage,
  DeleteJobOptions,
  JobWriteOptions,
  Monque,
  Job,
  RetryJobOptions,
  ProcessingState,
  QueueStats,
  QueueViewSummary,
  ScheduleOptions,
} from "@monque/core";
import { MonqueError } from "@monque/core";
import { Injectable } from "@tsed/di";
import type { ObjectId } from "mongodb";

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
  async enqueue<T>(
    job: JobReference<T>,
    data: JobPayload<T>,
    options?: EnqueueOptions,
  ): Promise<Job<T>> {
    return await this.monque.enqueue<T>(job, data, options);
  }

  /** Add several jobs with one write. */
  async enqueueMany<References extends readonly JobReference[]>(
    jobs: EnqueueBatch<References>,
    options?: JobWriteOptions,
  ): Promise<EnqueueManyResult> {
    return await this.monque.enqueueMany(jobs, options);
  }

  /**
   * Add a recurring job.
   *
   * @param cron - Cron expression with five fields, or a name such as `@daily`
   */
  async schedule<T>(
    cron: string,
    job: JobReference<T>,
    data: JobPayload<T>,
    options?: ScheduleOptions,
  ): Promise<Job<T>> {
    return await this.monque.schedule<T>(cron, job, data, options);
  }

  /** Cancel a pending job. Returns `null` if the job does not exist. */
  async cancelJob(jobId: ObjectId | string): Promise<Job | null> {
    return await this.monque.cancelJob(jobId);
  }

  /** Run a failed or cancelled job again. Returns `null` if the job does not exist. */
  async retryJob(jobId: ObjectId | string, options?: RetryJobOptions): Promise<Job | null> {
    return await this.monque.retryJob(jobId, options);
  }

  /** Change the date of a pending job. Returns `null` if the job does not exist. */
  async rescheduleJob(jobId: ObjectId | string, runAt: Date): Promise<Job | null> {
    return await this.monque.rescheduleJob(jobId, runAt);
  }

  /**
   * Change the priority of a pending job, also for its later runs. Returns `null` if the job does not
   * exist.
   */
  async setJobPriority(jobId: ObjectId | string, priority: number): Promise<Job | null> {
    return await this.monque.setJobPriority(jobId, priority);
  }

  /** Delete a job. Returns `false` if the job does not exist. */
  async deleteJob(jobId: ObjectId | string, options?: DeleteJobOptions): Promise<boolean> {
    return await this.monque.deleteJob(jobId, options);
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
  async getJob<T = unknown>(jobId: ObjectId | string): Promise<Job<T> | null> {
    return await this.monque.getJob(jobId);
  }

  /** Read one page of jobs. Pass its `cursor` to read the next page. */
  async listJobs<Definition extends JobDefinition>(
    options: DefinedCursorOptions<Definition>,
  ): Promise<CursorPage<JobInput<Definition>>>;
  async listJobs<T = unknown>(options?: CursorOptions): Promise<CursorPage<T>>;
  async listJobs<T>(options?: CursorOptions): Promise<CursorPage<T>> {
    return await this.monque.listJobs(options);
  }

  /** Read one page of jobs without their payloads. */
  async listJobSummaries(options?: CursorOptions): Promise<JobSummaryPage> {
    return await this.monque.listJobSummaries(options);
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

  /** Claim no more jobs, for one job or for all. Running jobs continue. */
  pause(job?: JobReference): void {
    this.monque.pause(job);
  }

  /** Claim jobs again, for one job or for all. */
  resume(job?: JobReference): void {
    this.monque.resume(job);
  }

  /** Whether the scheduler, or the worker of this job, is paused. */
  isPaused(job?: JobReference): boolean {
    return this.monque.isPaused(job);
  }

  /** The ID and the pause state of the scheduler, or of the worker of this job. */
  getProcessingState(job?: JobReference): ProcessingState {
    return this.monque.getProcessingState(job);
  }

  /** Whether the scheduler runs. Always `false` with `disableJobProcessing`. */
  isRunning(): boolean {
    return this.monque.isRunning();
  }
}
