import type { StandardSchemaV1 } from "@standard-schema/spec";

import type { JobDefinition } from "@/jobs";
import { validateJobName } from "@/shared";

/**
 * Define a job once, and use the definition instead of its name. TypeScript then knows the payload
 * wherever you enqueue the job and in its handler.
 *
 * The schema can come from any library that supports Standard Schema, such as Zod or Valibot. The
 * worker checks each payload with it. `enqueue()` only checks the types. Without a schema, pass the
 * type of the payload, because `defineJob('send-email')` alone accepts every payload.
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
 */
export function defineJob<Schema extends StandardSchemaV1>(
  name: string,
  options: { readonly schema: Schema },
): JobDefinition<StandardSchemaV1.InferInput<Schema>, StandardSchemaV1.InferOutput<Schema>>;
export function defineJob<Payload>(name: string): JobDefinition<Payload>;
export function defineJob(
  name: string,
  { schema }: Pick<JobDefinition, "schema"> = {},
): JobDefinition {
  validateJobName(name);

  return { kind: "job", name, ...(schema && { schema }) };
}

export const toDefinition = <Input, Output>(
  job: string | JobDefinition<Input, Output>,
): JobDefinition<Input, Output> =>
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- A job is a name or a definition, and only this tells them apart.
  typeof job === "string" ? { kind: "job", name: job } : job;
