import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import {
  BulkActionResultDtoSchema,
  CapabilitiesDtoSchema,
  DeleteJobDtoSchema,
  JobCursorPageDtoSchema,
  JobDetailInputDtoSchema,
  JobDtoSchema,
  JobListQueryDtoSchema,
  JobSelectorDtoSchema,
  JobStatsQueryDtoSchema,
  ManagementErrorDtoSchema,
  ProcessingActionDtoSchema,
  ProcessingQueryDtoSchema,
  ProcessingStateDtoSchema,
  QueueStatsDtoSchema,
  QueueViewQueryDtoSchema,
  QueueViewSummaryListDtoSchema,
  RescheduleJobInputDtoSchema,
  SetJobPriorityInputDtoSchema,
  SchedulerHealthDtoSchema,
  SelectedJobActionsDtoSchema,
} from "../schemas/index.js";

/** A route with an ID in its path takes `{ params, body }` as input, and every other route a flat object. */
const route = (
  method: "GET" | "POST" | "DELETE",
  path: `/api/v1/${string}`,
  operationId: string,
  successDescription = "Successful response",
) =>
  oc.meta(
    openapi({
      method,
      path,
      operationId,
      successDescription,
      successStatus: 200,
      ...(path.includes("{id}") && { inputStructure: "detailed" as const }),
    }),
  );

const error = { data: ManagementErrorDtoSchema };

const ManagementMutationErrors = {
  BAD_REQUEST: error,
  FORBIDDEN: error,
  CONFLICT: error,
  INTERNAL_SERVER_ERROR: error,
};

const SingleJobActionErrors = { ...ManagementMutationErrors, NOT_FOUND: error };

/**
 * oRPC contract of the Management API. Use it to create a typed oRPC client.
 *
 * It has every route, also for actions that the scheduler behind the API does not support.
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export const managementContract = {
  processingState: route("GET", "/api/v1/processing", "getProcessingState")
    .input(ProcessingQueryDtoSchema.optional())
    .errors(ManagementMutationErrors)
    .output(ProcessingStateDtoSchema),
  pauseProcessing: route("POST", "/api/v1/processing/actions/pause", "pauseProcessing")
    .input(ProcessingActionDtoSchema)
    .errors(ManagementMutationErrors)
    .output(ProcessingStateDtoSchema),
  resumeProcessing: route("POST", "/api/v1/processing/actions/resume", "resumeProcessing")
    .input(ProcessingActionDtoSchema)
    .errors(ManagementMutationErrors)
    .output(ProcessingStateDtoSchema),
  selectedJobActions: route(
    "POST",
    "/api/v1/jobs/actions/selected",
    "selectedJobActions",
    "Per-job action outcomes",
  )
    .input(SelectedJobActionsDtoSchema)
    .errors(ManagementMutationErrors)
    .output(BulkActionResultDtoSchema),
  health: route("GET", "/api/v1/health", "getSchedulerHealth").output(SchedulerHealthDtoSchema),
  capabilities: route("GET", "/api/v1/capabilities", "getCapabilities")
    .input(ProcessingQueryDtoSchema.optional())
    .output(CapabilitiesDtoSchema),
  queueViews: route("GET", "/api/v1/queue-views", "listQueueViews")
    .input(QueueViewQueryDtoSchema.optional())
    .output(QueueViewSummaryListDtoSchema),
  jobs: route("GET", "/api/v1/jobs", "listJobs")
    .input(JobListQueryDtoSchema)
    .output(JobCursorPageDtoSchema),
  jobStats: route("GET", "/api/v1/jobs/stats", "getJobStats")
    .input(JobStatsQueryDtoSchema)
    .output(QueueStatsDtoSchema),
  job: route("GET", "/api/v1/jobs/{id}", "getJob")
    .input(JobDetailInputDtoSchema)
    .output(JobDtoSchema),
  cancelJob: route("POST", "/api/v1/jobs/{id}/actions/cancel", "cancelJob")
    .input(JobDetailInputDtoSchema)
    .errors(SingleJobActionErrors)
    .output(JobDtoSchema),
  retryJob: route("POST", "/api/v1/jobs/{id}/actions/retry", "retryJob")
    .input(JobDetailInputDtoSchema)
    .errors(SingleJobActionErrors)
    .output(JobDtoSchema),
  rescheduleJob: route("POST", "/api/v1/jobs/{id}/actions/reschedule", "rescheduleJob")
    .input(RescheduleJobInputDtoSchema)
    .errors(SingleJobActionErrors)
    .output(JobDtoSchema),
  setJobPriority: route("POST", "/api/v1/jobs/{id}/actions/priority", "setJobPriority")
    .input(SetJobPriorityInputDtoSchema)
    .errors(SingleJobActionErrors)
    .output(JobDtoSchema),
  deleteJob: route("DELETE", "/api/v1/jobs/{id}", "deleteJob")
    .input(JobDetailInputDtoSchema)
    .errors(SingleJobActionErrors)
    .output(DeleteJobDtoSchema),
  cancelJobs: route("POST", "/api/v1/jobs/actions/cancel", "cancelJobs")
    .input(JobSelectorDtoSchema)
    .errors(ManagementMutationErrors)
    .output(BulkActionResultDtoSchema),
  retryJobs: route("POST", "/api/v1/jobs/actions/retry", "retryJobs")
    .input(JobSelectorDtoSchema)
    .errors(ManagementMutationErrors)
    .output(BulkActionResultDtoSchema),
  deleteJobs: route("POST", "/api/v1/jobs/actions/delete", "deleteJobs")
    .input(JobSelectorDtoSchema)
    .errors(ManagementMutationErrors)
    .output(BulkActionResultDtoSchema),
};

/**
 * Type of `managementContract`.
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export type ManagementContract = typeof managementContract;
