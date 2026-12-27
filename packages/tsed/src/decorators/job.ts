import type { JobDefinition, JobHandler, JobReference, WorkerOptions } from "@monque/core";

import { appendJobMetadata, nameOf } from "./append-job-metadata.js";
import type { JobDecoratorTarget } from "./types.js";

type MethodOf<Definition> =
  Definition extends JobDefinition<unknown, infer Output>
    ? <Method extends JobHandler<Output>>(
        target: JobDecoratorTarget,
        propertyKey: string | symbol,
        descriptor: TypedPropertyDescriptor<Method>,
      ) => void
    : MethodDecorator;

/**
 * Registers a method as a worker. The method gets the job and `{ signal }`.
 *
 * @param job - A job name, or a definition from `defineJob()`. The full name is
 * `<namespace>.<name>` if the controller has a namespace. A definition already has the full name, and
 * TypeScript checks the payload type of the method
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
 *
 * @example With a definition
 * ```typescript
 * const sendPush = defineJob("notifications.push", { schema: pushSchema });
 *
 * @JobController()
 * export class NotificationJobs {
 *   @Job(sendPush, { concurrency: 10 })
 *   async sendPush(job: JobOf<typeof sendPush>) {
 *     await pushService.send(job.data);
 *   }
 * }
 * ```
 */
export function Job<Definition extends JobReference>(
  job: Definition,
  options?: WorkerOptions,
): MethodOf<Definition>;
export function Job(job: JobReference, options: WorkerOptions = {}) {
  return (target: JobDecoratorTarget, method: string | symbol): void => {
    appendJobMetadata(target, { ...nameOf(job), method, opts: options });
  };
}
