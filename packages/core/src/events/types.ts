import type { Job } from "@/jobs";

/**
 * The events of a scheduler and their payloads. Listeners run synchronously. If one throws, the
 * `scheduler:error` event has its error.
 */
export interface MonqueEventMap {
  /**
   * An attempt starts. The payload is not validated yet. If the scheduler loses the job or is disposed
   * before the handler runs, no `job:complete` or `job:fail` follows, and the job runs again later.
   */
  "job:start": Job;
  /** A job succeeded. */
  "job:complete": {
    job: Job;
    /** Milliseconds that the validation and the handler took. */
    duration: number;
  };
  /** An attempt failed. */
  "job:fail": {
    job: Job;
    error: Error;
    /** False if the job failed for good. */
    willRetry: boolean;
  };
  /**
   * Something other than an attempt failed, for example a poll, a heartbeat, the write of a result or a
   * listener. A `ShutdownTimeoutError` also arrives here.
   */
  "scheduler:error": {
    error: Error;
    job?: Job;
  };
  /** Jobs with an expired lease became pending again. */
  "stale:recovered": {
    count: number;
  };
  /** The change stream is open. */
  "changestream:connected": undefined;
  /** The change stream failed. The scheduler polls until it is open again. */
  "changestream:error": {
    error: Error;
  };
  /** `stop()` or `dispose()` closed the change stream. */
  "changestream:closed": undefined;
  /** The scheduler gave up on change streams and only polls. */
  "changestream:fallback": {
    reason: string;
  };
  /** `cancelJob()` cancelled a job. */
  "job:cancelled": {
    job: Job;
  };
  /** `retryJob()` made a job pending again. */
  "job:retried": {
    job: Job;
    previousStatus: "failed" | "cancelled";
  };
  /** `deleteJob()` deleted a job. */
  "job:deleted": {
    jobId: string;
  };
  /** `cancelJobs()` cancelled at least one job. */
  "jobs:cancelled": {
    count: number;
  };
  /** `retryJobs()` made at least one job pending again. */
  "jobs:retried": {
    count: number;
  };
  /** `deleteJobs()` deleted at least one job. */
  "jobs:deleted": {
    count: number;
  };
}

/** Deliver an event to every listener before it returns. Never throws. */
export type EmitEvent = <K extends keyof MonqueEventMap>(
  event: K,
  payload: MonqueEventMap[K],
) => boolean;
