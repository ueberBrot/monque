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

/** Every route can return these. An adapter answers 400 to an invalid `Host` header, also for `/health`. */
const CommonErrors = { BAD_REQUEST: {}, FORBIDDEN: {}, INTERNAL_SERVER_ERROR: {} };

const ActionErrors = { PAYLOAD_TOO_LARGE: {} };

const ProcessingActionErrors = { ...ActionErrors, CONFLICT: {} };

const JobActionErrors = { ...ActionErrors, NOT_FOUND: {}, CONFLICT: {} };

/** A route with an ID in its path takes `{ params, body }` as input, and every other route a flat object. */
const route = (
  method: "GET" | "POST" | "DELETE",
  path: `/api/v1/${string}`,
  operationId: string,
  successDescription = "Successful response",
) =>
  oc
    .meta(
      openapi({
        method,
        path,
        operationId,
        successDescription,
        successStatus: 200,
        ...(path.includes("{id}") && { inputStructure: "detailed" as const }),
      }),
    )
    .errors(CommonErrors);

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
    .output(ProcessingStateDtoSchema),
  pauseProcessing: route("POST", "/api/v1/processing/actions/pause", "pauseProcessing")
    .input(ProcessingActionDtoSchema)
    .errors(ProcessingActionErrors)
    .output(ProcessingStateDtoSchema),
  resumeProcessing: route("POST", "/api/v1/processing/actions/resume", "resumeProcessing")
    .input(ProcessingActionDtoSchema)
    .errors(ProcessingActionErrors)
    .output(ProcessingStateDtoSchema),
  selectedJobActions: route(
    "POST",
    "/api/v1/jobs/actions/selected",
    "selectedJobActions",
    "Per-job action outcomes",
  )
    .input(SelectedJobActionsDtoSchema)
    .errors(ActionErrors)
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
    .errors({ NOT_FOUND: {} })
    .output(JobDtoSchema),
  cancelJob: route("POST", "/api/v1/jobs/{id}/actions/cancel", "cancelJob")
    .input(JobDetailInputDtoSchema)
    .errors(JobActionErrors)
    .output(JobDtoSchema),
  retryJob: route("POST", "/api/v1/jobs/{id}/actions/retry", "retryJob")
    .input(JobDetailInputDtoSchema)
    .errors(JobActionErrors)
    .output(JobDtoSchema),
  rescheduleJob: route("POST", "/api/v1/jobs/{id}/actions/reschedule", "rescheduleJob")
    .input(RescheduleJobInputDtoSchema)
    .errors(JobActionErrors)
    .output(JobDtoSchema),
  setJobPriority: route("POST", "/api/v1/jobs/{id}/actions/priority", "setJobPriority")
    .input(SetJobPriorityInputDtoSchema)
    .errors(JobActionErrors)
    .output(JobDtoSchema),
  deleteJob: route("DELETE", "/api/v1/jobs/{id}", "deleteJob")
    .input(JobDetailInputDtoSchema)
    .errors(JobActionErrors)
    .output(DeleteJobDtoSchema),
  cancelJobs: route("POST", "/api/v1/jobs/actions/cancel", "cancelJobs")
    .input(JobSelectorDtoSchema)
    .errors(ActionErrors)
    .output(BulkActionResultDtoSchema),
  retryJobs: route("POST", "/api/v1/jobs/actions/retry", "retryJobs")
    .input(JobSelectorDtoSchema)
    .errors(ActionErrors)
    .output(BulkActionResultDtoSchema),
  deleteJobs: route("POST", "/api/v1/jobs/actions/delete", "deleteJobs")
    .input(JobSelectorDtoSchema)
    .errors(ActionErrors)
    .output(BulkActionResultDtoSchema),
};

/**
 * Type of `managementContract`.
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export type ManagementContract = typeof managementContract;
