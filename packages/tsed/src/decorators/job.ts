import { appendJobMetadata } from "./append-job-metadata.js";
import type { JobDecoratorOptions, JobDecoratorTarget, JobMetadata } from "./types.js";

/**
 * Registers a method as a job handler. The method will be called when a job
 * with the matching name is picked up for processing.
 *
 * @param name - Job name (combined with controller namespace if present).
 * @param options - Job configuration options.
 *
 * @example
 * ```typescript
 * @JobController("notifications")
 * export class NotificationJobs {
 *   @Job("push", { concurrency: 10 })
 *   async sendPush(job: Job<PushPayload>) {
 *     await pushService.send(job.data);
 *   }
 * }
 * ```
 */
export const Job = function Job(name: string, options?: JobDecoratorOptions): MethodDecorator {
  return <T>(
    target: JobDecoratorTarget,
    propertyKey: string | symbol,
    _descriptor: TypedPropertyDescriptor<T>,
  ): void => {
    const jobMetadata: JobMetadata = {
      name,
      method: propertyKey,
      opts: options ?? {},
    };

    appendJobMetadata(target, jobMetadata);
  };
};
