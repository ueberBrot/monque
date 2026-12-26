import type { CapabilitiesDto, JobDto } from "@monque/management/contract";
import { ResponseError } from "@orpc/client";

import type { DashboardManagementApi } from "@/management-client";
import { readManagementError } from "@/management-errors";

const JOB_ACTION_ORDER = ["cancel", "retry", "reschedule", "priority", "delete"] as const;

type JobActionKey = (typeof JOB_ACTION_ORDER)[number];

type JobActionScope = "bulk" | "single";

interface JobActionAvailability {
  readonly disabled: boolean;
  readonly reason: string | null;
}

interface JobActionFeedback {
  readonly description: string;
  readonly title: string;
  readonly tone: JobActionFeedbackTone;
}

type JobActionFeedbackTone = "danger" | "warning";

type JobActionRequest =
  | { readonly action: Exclude<JobActionKey, "reschedule" | "priority"> }
  | { readonly action: "reschedule"; readonly nextRunAt: string }
  | { readonly action: "priority"; readonly priority: number };

type RunJobActionsInput = JobActionRequest & {
  readonly jobIds: readonly string[];
};

interface JobActionsResult {
  readonly count: number;
  /** Jobs as the action left them. Empty for a deleted job and for several jobs. */
  readonly jobs: readonly JobDto[];
  readonly failed: readonly string[];
  readonly firstError: ResponseError | null;
  readonly authorizationChanged: boolean;
}

interface JobActionDialogState {
  readonly action: JobActionKey;
  readonly jobIds: readonly string[];
  readonly jobName?: string;
  /** Current run time in UTC. */
  readonly nextRunAt: string | undefined;
  readonly priority?: string;
  readonly scope: JobActionScope;
}

const prepareSingleJobAction = (
  action: JobActionKey,
  job: Pick<JobDto, "id" | "name" | "nextRunAt" | "priority">,
):
  | { readonly type: "confirm"; readonly state: JobActionDialogState }
  | { readonly type: "run"; readonly input: RunJobActionsInput } => {
  const jobIds = [job.id];

  if (action === "cancel" || action === "retry") {
    return { type: "run", input: { action, jobIds } };
  }

  return {
    type: "confirm",
    state: {
      action,
      jobIds,
      jobName: job.name,
      nextRunAt: job.nextRunAt,
      priority: String(job.priority),
      scope: "single",
    },
  };
};

const runJobAction = async (
  { client }: DashboardManagementApi,
  id: string,
  request: JobActionRequest,
): Promise<readonly JobDto[]> => {
  const params = { id };

  if (request.action === "delete") {
    await client.deleteJob({ params });

    return [];
  }

  if (request.action === "reschedule") {
    return [await client.rescheduleJob({ params, body: { nextRunAt: request.nextRunAt } })];
  }

  if (request.action === "priority") {
    return [await client.setJobPriority({ params, body: { priority: request.priority } })];
  }

  const run = request.action === "cancel" ? client.cancelJob : client.retryJob;

  return [await run({ params })];
};

const runJobActions = async (
  managementApi: DashboardManagementApi,
  { jobIds, ...request }: RunJobActionsInput,
): Promise<JobActionsResult> => {
  const [firstId, ...otherIds] = jobIds;

  if (firstId !== undefined && otherIds.length === 0) {
    return {
      count: 1,
      jobs: await runJobAction(managementApi, firstId, request),
      failed: [],
      firstError: null,
      authorizationChanged: false,
    };
  }

  const { count, errors } = await managementApi.client.selectedJobActions({
    ...request,
    ids: [...jobIds],
  });

  const errorsById = new Map(errors.map((error) => [error.jobId, error]));
  const failures = jobIds.flatMap((id) => errorsById.get(id) ?? []);
  const [first] = failures;

  return {
    count,
    jobs: [],
    failed: failures.map(({ jobId }) => jobId),
    firstError: first
      ? new ResponseError({
          message: first.error,
          response: { status: first.status ?? 500, headers: {}, body: null },
        })
      : null,
    authorizationChanged: errors.some(({ status }) => status === 403),
  };
};

const JOB_ACTION_DEFINITIONS = {
  cancel: {
    label: "Cancel",
    capability: "cancel",
    bulkCapability: "cancelBulk",
    statuses: new Set<JobDto["status"]>(["pending"]),
    reason: "Only pending jobs can be cancelled.",
    bulkReason: "Bulk cancel requires every selected job to be pending.",
  },
  retry: {
    label: "Retry",
    capability: "retry",
    bulkCapability: "retryBulk",
    statuses: new Set<JobDto["status"]>(["failed", "cancelled"]),
    reason: "Only failed or cancelled jobs can be retried.",
    bulkReason: "Bulk retry requires every selected job to be failed or cancelled.",
  },
  reschedule: {
    label: "Reschedule",
    capability: "reschedule",
    bulkCapability: "reschedule",
    statuses: new Set<JobDto["status"]>(["pending"]),
    reason: "Only pending jobs can be rescheduled.",
    bulkReason: "Bulk reschedule requires every selected job to be pending.",
  },
  priority: {
    label: "Change priority",
    capability: "setJobPriority",
    bulkCapability: "setJobPriority",
    statuses: new Set<JobDto["status"]>(["pending"]),
    reason: "Only pending jobs can have their priority changed.",
    bulkReason: "Changing priority requires every selected job to be pending.",
  },
  delete: {
    label: "Delete",
    capability: "delete",
    bulkCapability: "deleteBulk",
    statuses: new Set<JobDto["status"]>(),
    reason: "",
    bulkReason: "",
  },
} as const satisfies Record<
  JobActionKey,
  {
    label: string;
    capability: keyof CapabilitiesDto["actions"];
    bulkCapability: keyof CapabilitiesDto["actions"];
    statuses: ReadonlySet<JobDto["status"]>;
    reason: string;
    bulkReason: string;
  }
>;

const getJobActionLabels = (action: JobActionKey, scope: JobActionScope) => {
  if (action === "priority") {
    return scope === "single"
      ? { actionLabel: "Change job priority", confirmationLabel: "Confirm priority change" }
      : {
          actionLabel: "Change priority for selected jobs",
          confirmationLabel: "Confirm priority changes",
        };
  }

  const noun = scope === "single" ? "job" : "selected jobs";

  return {
    actionLabel: `${JOB_ACTION_DEFINITIONS[action].label} ${noun}`,
    confirmationLabel: `Confirm ${action} ${noun}`,
  };
};

const getJobActionAvailability = (
  jobs: readonly JobDto[],
  capabilities: CapabilitiesDto | undefined,
  action: JobActionKey,
  scope: JobActionScope,
): JobActionAvailability => {
  const definition = JOB_ACTION_DEFINITIONS[action];
  const bulk = scope === "bulk";

  if (!capabilities) {
    return { disabled: true, reason: "Your permissions have not loaded yet." };
  }

  if (
    !capabilities.actions[definition.capability] ||
    (bulk && !capabilities.actions[definition.bulkCapability])
  ) {
    return {
      disabled: true,
      reason: capabilities.readOnly
        ? "This dashboard is read-only."
        : "Your host application has not enabled this action for you.",
    };
  }

  if (action === "delete" || jobs.every((job) => definition.statuses.has(job.status))) {
    return { disabled: false, reason: null };
  }

  return { disabled: true, reason: bulk ? definition.bulkReason : definition.reason };
};

const formatJobCount = (count: number, adjective = ""): string =>
  `${count} ${adjective}${count === 1 ? "job" : "jobs"}`;

const getActionSuccessFeedback = (
  action: JobActionKey,
  count = 1,
): Pick<JobActionFeedback, "title" | "description"> => {
  const single = count === 1;
  const jobs = formatJobCount(count);

  return {
    cancel: {
      title: single ? "Job cancelled" : "Jobs cancelled",
      description: `${jobs} will not run.`,
    },
    retry: {
      title: single ? "Job retried" : "Jobs retried",
      description: `${jobs} will run again.`,
    },
    reschedule: {
      title: single ? "Job rescheduled" : "Jobs rescheduled",
      description: `Set a new run time for ${jobs}.`,
    },
    priority: {
      title: single ? "Job priority changed" : "Job priorities changed",
      description: `Set a new priority for ${jobs}.`,
    },
    delete: {
      title: single ? "Job deleted" : "Jobs deleted",
      description: `${jobs} deleted permanently.`,
    },
  }[action];
};

const DEFAULT_ERROR_FEEDBACK: JobActionFeedback = {
  tone: "danger",
  title: "Action failed",
  description: "The action could not be completed. Refresh the page and try again.",
};

const ERROR_FEEDBACK_BY_STATUS = new Map<number | undefined, JobActionFeedback>([
  [
    409,
    {
      tone: "warning",
      title: "State conflict",
      description: "The job changed before this action completed. The view has been refreshed.",
    },
  ],
  [
    404,
    {
      tone: "warning",
      title: "Job not found",
      description: "The selected job is no longer available. The view has been refreshed.",
    },
  ],
  [
    403,
    {
      tone: "warning",
      title: "Action unavailable",
      description: "You do not have permission for this action.",
    },
  ],
]);

const getActionErrorFeedback = (
  error: Parameters<typeof readManagementError>[0],
): JobActionFeedback => {
  const { status, message } = readManagementError(error);
  const feedback = ERROR_FEEDBACK_BY_STATUS.get(status) ?? DEFAULT_ERROR_FEEDBACK;

  return { ...feedback, description: message ?? feedback.description };
};

export {
  formatJobCount,
  getActionErrorFeedback,
  getActionSuccessFeedback,
  getJobActionAvailability,
  getJobActionLabels,
  JOB_ACTION_DEFINITIONS,
  JOB_ACTION_ORDER,
  type JobActionDialogState,
  type JobActionFeedback,
  type JobActionFeedbackTone,
  type JobActionKey,
  type JobActionRequest,
  type JobActionsResult,
  prepareSingleJobAction,
  type RunJobActionsInput,
  runJobActions,
};
