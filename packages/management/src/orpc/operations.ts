import { InvalidCursorError, InvalidJobIdentifierError, JobStateError } from "@monque/core";
import type { CursorOptions, PersistedJob } from "@monque/core";
import { COMMON_ERROR_STATUSES } from "@orpc/openapi";
import { ORPCError } from "@orpc/server";

import { mapConcurrently } from "../concurrency.js";
import {
  toBulkActionResultDto,
  toDeleteJobDto,
  toJobSummaryDto,
  toJobSummaryPageDto,
  toQueueStatsDto,
  toQueueViewSummaryListDto,
  toSchedulerHealthDto,
} from "../mappers/index.js";
import type {
  BulkActionResultDto,
  CapabilitiesDto,
  DeleteJobDto,
  JobCursorPageDto,
  JobDto,
  JobListQueryDto,
  JobSelectorDto,
  JobStatsQueryDto,
  ProcessingActionDto,
  ProcessingStateDto,
  QueueStatsDto,
  QueueViewQueryDto,
  QueueViewSummaryListDto,
  SchedulerHealthDto,
  SelectedJobActionsDto,
} from "../schemas/index.js";
import { createManagementActionPolicy } from "../surface/action-policy.js";
import { parseObjectId, toJobCursorOptions, toJobSelector } from "../surface/request-mapping.js";
import type { ManagementAction, ManagementOptions } from "../surface/types.js";

const MAX_CONCURRENT_JOB_ACTIONS = 5;

const BULK_METHODS = {
  cancelBulk: "cancelJobs",
  retryBulk: "retryJobs",
  deleteBulk: "deleteJobs",
} as const;

type SingleJobMutationInput =
  | { action: "cancel" | "retry" }
  | { action: "reschedule"; nextRunAt: string }
  | { action: "setJobPriority"; priority: number };

const jobNotFound = () => new ORPCError("NOT_FOUND", { message: "Job not found" });

/** Show the message of one kind of scheduler error to the client. Others stay internal. */
const exposeError = async <A>(
  expected: typeof InvalidCursorError | typeof InvalidJobIdentifierError | typeof JobStateError,
  code: "BAD_REQUEST" | "CONFLICT",
  operation: () => Promise<A>,
): Promise<A> => {
  try {
    return await operation();
  } catch (error) {
    throw error instanceof expected ? new ORPCError(code, { message: error.message }) : error;
  }
};

/** What the management API does, without its transport. Rejects with an `ORPCError` for clients. */
export const createManagementOperations = function createManagementOperations<TContext>(
  options: ManagementOptions<TContext>,
) {
  const policy = createManagementActionPolicy(options);

  const readProcessingState = async (name?: string): Promise<ProcessingStateDto> =>
    await exposeError(InvalidJobIdentifierError, "BAD_REQUEST", async () => {
      if (!options.monque.getProcessingState) {
        throw new ORPCError("FORBIDDEN", { message: "Processing state is unsupported" });
      }

      const state = await options.monque.getProcessingState(name);

      const result: ProcessingStateDto = {
        instanceId: state.instanceId,
        paused: state.paused,
        globallyPaused: state.globallyPaused,
      };

      if (state.name !== undefined) {
        result.name = state.name;
      }

      return result;
    });

  const processingState = async (
    name: string | undefined,
    context: TContext,
  ): Promise<ProcessingStateDto> => {
    await policy.requireAction("read", context);

    return await readProcessingState(name);
  };

  const processingAction = async (
    action: "pause" | "resume",
    input: ProcessingActionDto,
    context: TContext,
  ): Promise<ProcessingStateDto> => {
    policy.requireSupported(action);
    const method = options.monque[action]?.bind(options.monque);
    const mutate = policy.requireMutation(action, method);
    await policy.requireAction(action, context, { name: input.name, instanceId: input.instanceId });
    const state = await readProcessingState(input.name);

    if (state.instanceId !== input.instanceId) {
      throw new ORPCError("CONFLICT", {
        message: "Scheduler instance changed; refresh before retrying",
      });
    }

    await mutate(input.name);

    return await readProcessingState(input.name);
  };

  const capabilities = async (
    name: string | undefined,
    context: TContext,
  ): Promise<CapabilitiesDto> => {
    const state = options.monque.getProcessingState ? await readProcessingState(name) : undefined;

    return await policy.getCapabilities(
      context,
      state ? { name: state.name, instanceId: state.instanceId } : {},
    );
  };

  const queueViews = async (
    filter: QueueViewQueryDto | undefined,
    context: TContext,
  ): Promise<QueueViewSummaryListDto> => {
    await policy.requireAction("read", context);
    const scope = filter?.name === undefined ? undefined : { name: filter.name };
    const summaries = await options.monque.getQueueViewSummaries(scope);

    // A collation on the collection can also match names that differ only in case.
    return toQueueViewSummaryListDto(
      scope ? summaries.filter((view) => view.name === scope.name) : summaries,
    );
  };

  const serializeJob = async (job: PersistedJob, context: TContext): Promise<JobDto> => {
    const dto = toJobSummaryDto(job);
    const serializers = options.serializePayloadByJobName;

    const serializePayload =
      (serializers && Object.hasOwn(serializers, job.name) ? serializers[job.name] : undefined) ??
      options.serializePayload;

    dto.payload = await (serializePayload
      ? serializePayload({ job, context, payload: job.data })
      : job.data);

    return dto;
  };

  const readJobsPage = async (
    cursorOptions: CursorOptions,
    summary: boolean,
    context: TContext,
  ): Promise<JobCursorPageDto> => {
    if (summary) {
      return toJobSummaryPageDto(await options.monque.getJobSummariesWithCursor(cursorOptions));
    }

    const page = await options.monque.getJobsWithCursor(cursorOptions);

    return {
      jobs: await Promise.all(page.jobs.map(async (job) => await serializeJob(job, context))),
      cursor: page.cursor,
      hasNextPage: page.hasNextPage,
      hasPreviousPage: page.hasPreviousPage,
    };
  };

  const jobs = async (input: JobListQueryDto, context: TContext): Promise<JobCursorPageDto> => {
    await policy.requireAction("read", context);
    const cursorOptions = toJobCursorOptions(input);

    if ("error" in cursorOptions) {
      throw new ORPCError("BAD_REQUEST", { message: cursorOptions.error });
    }

    return await exposeError(
      InvalidCursorError,
      "BAD_REQUEST",
      async () => await readJobsPage(cursorOptions, input.view === "summary", context),
    );
  };

  const jobStats = async (input: JobStatsQueryDto, context: TContext): Promise<QueueStatsDto> => {
    await policy.requireAction("read", context);

    return toQueueStatsDto(
      await options.monque.getQueueStats(
        input.name === undefined ? undefined : { name: input.name },
      ),
    );
  };

  const readPersistedJob = async (
    idInput: string,
  ): Promise<{ readonly id: string; readonly job: PersistedJob }> => {
    const id = parseObjectId(idInput);

    if ("error" in id) {
      throw new ORPCError("BAD_REQUEST", { message: id.error });
    }

    const job = await options.monque.getJob(idInput);

    if (!job) {
      throw jobNotFound();
    }

    return { id: id.value.toHexString(), job };
  };

  const readJob = async (idInput: string, context: TContext): Promise<JobDto> => {
    await policy.requireAction("read", context);
    const { job } = await readPersistedJob(idInput);

    return await serializeJob(job, context);
  };

  /** Find the job and make sure that the caller may change it. Returns its normalized ID. */
  const authorizeJobMutation = async (
    action: Exclude<ManagementAction, "read">,
    idInput: string,
    context: TContext,
  ): Promise<string> => {
    const { id, job } = await readPersistedJob(idInput);
    await policy.requireAction(action, context, { job });

    return id;
  };

  const findJobMutator = (
    input: SingleJobMutationInput,
  ): ((id: string) => Promise<PersistedJob | null>) | undefined => {
    const { monque } = options;

    switch (input.action) {
      case "cancel": {
        return monque.cancelJob?.bind(monque);
      }

      case "retry": {
        return monque.retryJob?.bind(monque);
      }

      case "reschedule": {
        const runAt = new Date(input.nextRunAt);
        const rescheduleJob = monque.rescheduleJob?.bind(monque);

        return rescheduleJob && (async (id) => await rescheduleJob(id, runAt));
      }

      case "setJobPriority": {
        const { priority } = input;
        const setJobPriority = monque.setJobPriority?.bind(monque);

        return setJobPriority && (async (id) => await setJobPriority(id, priority));
      }

      default: {
        return undefined;
      }
    }
  };

  const executeJobMutation = async (
    input: SingleJobMutationInput,
    idInput: string,
    context: TContext,
  ): Promise<PersistedJob> => {
    const mutate = policy.requireMutation(input.action, findJobMutator(input));
    const id = await authorizeJobMutation(input.action, idInput, context);
    const updated = await exposeError(JobStateError, "CONFLICT", async () => await mutate(id));

    if (!updated) {
      throw jobNotFound();
    }

    return updated;
  };

  const mutateJob = async (
    input: SingleJobMutationInput,
    idInput: string,
    context: TContext,
  ): Promise<JobDto> =>
    await serializeJob(await executeJobMutation(input, idInput, context), context);

  const executeJobDeletion = async (idInput: string, context: TContext): Promise<void> => {
    const remove = policy.requireMutation("delete", options.monque.deleteJob?.bind(options.monque));
    const id = await authorizeJobMutation("delete", idInput, context);

    if (!(await remove(id))) {
      throw jobNotFound();
    }
  };

  const deleteJob = async (idInput: string, context: TContext): Promise<DeleteJobDto> => {
    await executeJobDeletion(idInput, context);

    return toDeleteJobDto();
  };

  const bulkJobMutation = async (
    action: keyof typeof BULK_METHODS,
    input: JobSelectorDto,
    context: TContext,
  ): Promise<BulkActionResultDto> => {
    const method = options.monque[BULK_METHODS[action]]?.bind(options.monque);
    const mutate = policy.requireMutation(action, method);
    const selector = toJobSelector(input);
    await policy.requireAction(action, context, { selector });

    return toBulkActionResultDto(
      await exposeError(JobStateError, "CONFLICT", async () => await mutate(selector)),
    );
  };

  const runSelectedAction = async (
    input: SelectedJobActionsDto,
    id: string,
    context: TContext,
  ): Promise<void> => {
    if (input.action === "delete") {
      await executeJobDeletion(id, context);
    } else if (input.action === "priority") {
      const { priority } = input;
      await executeJobMutation({ action: "setJobPriority", priority }, id, context);
    } else if (input.action === "reschedule") {
      await executeJobMutation(input, id, context);
    } else {
      await executeJobMutation({ action: input.action }, id, context);
    }
  };

  const selectedJobActions = async (
    input: SelectedJobActionsDto,
    context: TContext,
    signal?: AbortSignal,
  ): Promise<BulkActionResultDto> => {
    let capability: Exclude<ManagementAction, "read">;

    if (input.action === "priority") {
      capability = "setJobPriority";
    } else if (input.action === "reschedule") {
      capability = "reschedule";
    } else {
      capability = `${input.action}Bulk`;
    }

    policy.requireSupported(capability);

    const ids = [
      ...new Set(input.ids.map((id) => (/^[a-fA-F0-9]{24}$/u.test(id) ? id.toLowerCase() : id))),
    ];

    await policy.requireAction(capability, context, { ids });

    const failures = await mapConcurrently(ids, MAX_CONCURRENT_JOB_ACTIONS, async (jobId) => {
      // A client that is gone does not want the remaining actions.
      signal?.throwIfAborted();

      try {
        await runSelectedAction(input, jobId, context);

        return null;
      } catch (error) {
        if (!(error instanceof ORPCError)) {
          return { jobId, status: 500, error: "Job action failed" };
        }

        const known = Object.entries(COMMON_ERROR_STATUSES).find(([code]) => code === error.code);

        return { jobId, status: known?.[1] ?? 400, error: error.message };
      }
    });

    const errors = failures.filter((failure) => failure !== null);

    return { count: ids.length - errors.length, errors };
  };

  const health = async (): Promise<SchedulerHealthDto> =>
    toSchedulerHealthDto(await options.monque.isHealthy());

  return {
    processingState,
    processingAction,
    capabilities,
    queueViews,
    jobs,
    jobStats,
    mutateJob,
    deleteJob,
    bulkJobMutation,
    selectedJobActions,
    health,
    job: readJob,
  };
};
