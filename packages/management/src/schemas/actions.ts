import { z } from "zod";

import { JobDetailParamsDtoSchema, JobDtoSchema, JobStatusDtoSchema } from "./job.js";

/**
 * Bulk job selector accepted by management mutation endpoints.
 *
 * Date filters are ISO 8601 strings and are converted to `Date` before calling Monque. JSON leaves out
 * a filter without a value, so an empty selector is an error and does not match every job.
 */
export const JobSelectorDtoSchema = z
  .strictObject({
    name: z.string().min(1).exactOptional(),
    status: z.union([JobStatusDtoSchema, z.array(JobStatusDtoSchema).min(1)]).exactOptional(),
    createdBefore: z.iso.datetime().exactOptional(),
    createdAfter: z.iso.datetime().exactOptional(),
  })
  .refine((selector) => Object.keys(selector).length > 0, "Set at least one filter")
  .meta({ id: "JobSelector", minProperties: 1 });

/** Bulk job selector accepted by management mutation endpoints. */
export type JobSelectorDto = z.infer<typeof JobSelectorDtoSchema>;

/** Per-job failure entry returned from bulk management actions. */
export const BulkActionErrorDtoSchema = z
  .object({
    jobId: z.string(),
    error: z.string(),
    status: z.number().int().optional(),
  })
  .strict();

/** Per-job failure entry returned from bulk management actions. */
export type BulkActionErrorDto = z.infer<typeof BulkActionErrorDtoSchema>;

/** Result returned from bulk cancel, retry, and delete actions. */
export const BulkActionResultDtoSchema = z
  .object({
    count: z.number().int().nonnegative(),
    errors: z.array(BulkActionErrorDtoSchema),
  })
  .strict()
  .meta({ id: "BulkActionResult" });

/** Result returned from bulk cancel, retry, and delete actions. */
export type BulkActionResultDto = z.infer<typeof BulkActionResultDtoSchema>;

/** Response body returned after a successful single-job delete. */
export const DeleteJobDtoSchema = z
  .object({
    deleted: z.literal(true),
  })
  .strict()
  .meta({ id: "DeleteJob" });

/** Response body returned after a successful single-job delete. */
export type DeleteJobDto = z.infer<typeof DeleteJobDtoSchema>;

/** Request body for rescheduling a job. */
export const RescheduleJobRequestDtoSchema = z
  .object({
    nextRunAt: z.iso.datetime(),
  })
  .strict()
  .meta({ id: "RescheduleJobRequest" });

/** Request body for rescheduling a job. */
export type RescheduleJobRequestDto = z.infer<typeof RescheduleJobRequestDtoSchema>;

/** Detailed oRPC input shape for the reschedule route. */
export const RescheduleJobInputDtoSchema = z
  .object({
    params: JobDetailParamsDtoSchema,
    query: z.object({}).strict().optional(),
    headers: z.looseObject({}).optional(),
    body: RescheduleJobRequestDtoSchema,
  })
  .strict();

/** Detailed oRPC input shape for the reschedule route. */
export type RescheduleJobInputDto = z.infer<typeof RescheduleJobInputDtoSchema>;

/** Request body for changing a pending Job's priority. */
export const SetJobPriorityRequestDtoSchema = z
  .strictObject({
    priority: JobDtoSchema.shape.priority,
  })
  .meta({ id: "SetJobPriorityRequest" });

export type SetJobPriorityRequestDto = z.infer<typeof SetJobPriorityRequestDtoSchema>;

/** Detailed oRPC input shape for the priority action. */
export const SetJobPriorityInputDtoSchema = z.strictObject({
  params: JobDetailParamsDtoSchema,
  query: z.object({}).strict().optional(),
  headers: z.looseObject({}).optional(),
  body: SetJobPriorityRequestDtoSchema,
});

export type SetJobPriorityInputDto = z.infer<typeof SetJobPriorityInputDtoSchema>;

/** Standard management error response body. */
export const ManagementErrorDtoSchema = z
  .object({
    error: z.string(),
  })
  .strict()
  .meta({ id: "ManagementError" });

/** Standard management error response body. */
export type ManagementErrorDto = z.infer<typeof ManagementErrorDtoSchema>;

const SelectedJobIdsSchema = z.array(JobDetailParamsDtoSchema.shape.id).min(1).max(100);

/** Operate only on the explicitly selected jobs, with per-job authorization. */
export const SelectedJobActionsDtoSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["cancel", "retry", "delete"]), ids: SelectedJobIdsSchema }),
  z.strictObject({
    action: z.literal("reschedule"),
    ids: SelectedJobIdsSchema,
    nextRunAt: z.iso.datetime(),
  }),
  z.strictObject({
    action: z.literal("priority"),
    ids: SelectedJobIdsSchema,
    priority: SetJobPriorityRequestDtoSchema.shape.priority,
  }),
]);

export type SelectedJobActionsDto = z.infer<typeof SelectedJobActionsDtoSchema>;
