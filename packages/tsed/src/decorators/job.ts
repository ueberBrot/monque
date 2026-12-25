import type { JobDefinition, JobHandler } from "@monque/core";

import { appendJobMetadata } from "./append-job-metadata.js";
import type { JobDecoratorOptions, JobDecoratorTarget, JobMetadata } from "./types.js";

const toMetadata = (
  job: string | JobDefinition,
  options: JobDecoratorOptions,
): Omit<JobMetadata, "method"> => {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- A job is a name or a definition, and only this tells them apart.
  if (typeof job === "string") {
    return { name: job, opts: options };
  }

  const { name, ...definition } = job;

  return { name, defined: true, opts: { ...options, ...definition } };
};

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
export function Job(name: string, options?: JobDecoratorOptions): MethodDecorator;
/**
 * Registers a method as the worker of a job definition. TypeScript checks the payload type of the
 * method. The name of the definition is the full name, also if the controller has a namespace.
 *
 * @example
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
export function Job<Output>(
  job: JobDefinition<unknown, Output>,
  options?: Omit<JobDecoratorOptions, "schema">,
): <Method extends JobHandler<Output>>(
  target: JobDecoratorTarget,
  propertyKey: string | symbol,
  descriptor: TypedPropertyDescriptor<Method>,
) => void;
export function Job(job: string | JobDefinition, options: JobDecoratorOptions = {}) {
  const metadata = toMetadata(job, options);

  return (target: JobDecoratorTarget, method: string | symbol): void => {
    appendJobMetadata(target, { ...metadata, method });
  };
}
