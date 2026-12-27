import type { StandardSchemaV1 } from "@standard-schema/spec";

import type { JobDefinition, JobReference } from "@/jobs";
import { InvalidJobIdentifierError, isNonEmptyName, validateJobName } from "@/shared";

/**
 * Define a job once, and use the definition instead of its name. TypeScript then knows the payload
 * wherever you enqueue the job and in its handler.
 *
 * The schema can come from any library that supports Standard Schema, such as Zod or Valibot. The
 * worker checks each payload with it, and a payload that does not match fails the job without a
 * retry. `enqueue()` only checks the types. Without a schema, pass the type of the payload.
 *
 * @throws {InvalidJobIdentifierError} If `name` is not valid
 *
 * @example With a schema
 * ```typescript
 * const sendEmail = defineJob('send-email', {
 *   schema: z.object({ to: z.email() }),
 * });
 *
 * monque.register(sendEmail, async ({ data }) => {
 *   await emailService.send(data.to);
 * });
 * await monque.enqueue(sendEmail, { to: 'user@example.com' });
 * ```
 *
 * @example With a type
 * ```typescript
 * const sendEmail = defineJob<{ to: string }>('send-email');
 * ```
 *
 * @example Without a payload
 * ```typescript
 * const cleanUp = defineJob('clean-up');
 *
 * await monque.enqueue(cleanUp, null);
 * ```
 */
export function defineJob<Schema extends StandardSchemaV1>(
  name: string,
  options: { readonly schema: Schema },
): JobDefinition<StandardSchemaV1.InferInput<Schema>, StandardSchemaV1.InferOutput<Schema>>;
export function defineJob(name: string): JobDefinition<null>;
export function defineJob<Payload>(name: string): JobDefinition<Payload>;
export function defineJob(
  name: string,
  { schema }: Pick<JobDefinition, "schema"> = {},
): JobDefinition {
  validateJobName(name);

  return { kind: "job", name, ...(schema && { schema }) };
}

/** Whether a value, for example the name in a filter, is a definition. */
export const isDefinition = (value: unknown): value is JobDefinition => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  return "kind" in value && value.kind === "job" && "name" in value && isNonEmptyName(value.name);
};

export const toDefinition = <Input, Output>(
  job: JobReference<Input, Output>,
): JobDefinition<Input, Output> => {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- A job is a name or a definition, and only this tells them apart.
  if (typeof job === "string") {
    return { kind: "job", name: job };
  }

  // oxlint-disable-next-line anti-slop/no-known-value-widening -- Callers without types can pass any value.
  if (!isDefinition(job)) {
    throw new InvalidJobIdentifierError("name", String(job), "A job is a name or a definition");
  }

  return job;
};

export const nameOf = (job: JobReference | undefined): string | undefined =>
  job === undefined ? undefined : toDefinition(job).name;
