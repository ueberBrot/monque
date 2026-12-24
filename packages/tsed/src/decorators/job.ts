import { appendJobMetadata } from "./append-job-metadata.js";
import type { JobDecoratorOptions, JobDecoratorTarget, JobMetadata } from "./types.js";

/**
 * Registers a method as a worker. The method gets the job and `{ signal }`.
 *
 * @param name - Job name. If the controller has a namespace, the full name is `<namespace>.<name>`.
 * @param options - Worker options, for example `concurrency`
 *
 * @example
 * ```typescript
 * @JobController("notifications")
 * export class NotificationJobs {
 *   // The full name is "notifications.push".
 *   @Job("push", { concurrency: 10 })
 *   async sendPush(job: MonqueJob<PushPayload>, { signal }: JobHandlerContext) {
 *     await pushService.send(job.data, { signal });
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
