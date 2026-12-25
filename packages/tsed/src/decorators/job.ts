import type { DefinedWorkerOptions, JobDefinition, JobHandler } from "@monque/core";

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

  const { name, schema } = job;

  return { name, defined: true, opts: { ...options, ...(schema && { schema }) } };
};

type MethodOf<Definition> =
  Definition extends JobDefinition<unknown, infer Output>
    ? <Method extends JobHandler<Output>>(
        target: JobDecoratorTarget,
        propertyKey: string | symbol,
        descriptor: TypedPropertyDescriptor<Method>,
      ) => void
    : MethodDecorator;

/** The brackets keep a union of a name and a definition in one piece, which allows no schema. */
type OptionsOf<Definition> = [Definition] extends [string]
  ? JobDecoratorOptions
  : DefinedWorkerOptions;

/**
 * Registers a method as a worker. The method gets the job and `{ signal }`.
 *
 * @param job - A job name, or a definition from `defineJob()`. The full name is
 * `<namespace>.<name>` if the controller has a namespace. A definition already has the full name, and
 * TypeScript checks the payload type of the method
 * @param options - Worker options, for example `concurrency`. With a definition, only the definition
 * can have a schema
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
export function Job<Definition extends string | JobDefinition>(
  job: Definition,
  options?: OptionsOf<Definition>,
): MethodOf<Definition>;
export function Job(job: string | JobDefinition, options: JobDecoratorOptions = {}) {
  const metadata = toMetadata(job, options);

  return (target: JobDecoratorTarget, method: string | symbol): void => {
    appendJobMetadata(target, { ...metadata, method });
  };
}
