import {
  InvalidCursorError,
  InvalidJobIdentifierError,
  InvalidJobQueryError,
  JobStateError,
} from "@monque/core";
import type { CursorOptions, CursorPage, PersistedJob } from "@monque/core";
import { COMMON_ERROR_STATUSES } from "@orpc/openapi";
import { ORPCError } from "@orpc/server";

import { mapConcurrently } from "../concurrency.js";
import {
  toBulkActionResultDto,
  toJobSummaryDto,
  toQueueStatsDto,
  toQueueViewSummaryListDto,
} from "../mappers/index.js";
import { presentValues } from "../present-values.js";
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
import { ACTION_METHODS, createManagementActionPolicy } from "./action-policy.js";
import { parseJobId, toJobCursorOptions, toJobSelector } from "./request-mapping.js";
import type {
  ManagementAction,
  ManagementAuthorizationInput,
  ManagementOptions,
  ManagementTextSerializationInput,
} from "./types.js";

const MAX_CONCURRENT_JOB_ACTIONS = 5;

type SingleJobMutationInput =
  | { action: "cancel" | "retry" }
  | { action: "reschedule"; nextRunAt: string }
  | { action: "setJobPriority"; priority: number };

const jobNotFound = () => new ORPCError("NOT_FOUND", { message: "Job not found" });

const INPUT_ERRORS = [InvalidCursorError, InvalidJobIdentifierError, InvalidJobQueryError];

/** Show the client why the scheduler rejects its request. Other errors stay internal. */
const exposeError = async <A>(operation: () => Promise<A>): Promise<A> => {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof JobStateError) {
      throw new ORPCError("CONFLICT", { message: error.message });
    }

    const rejected = INPUT_ERRORS.some((expected) => error instanceof expected);

    throw rejected && error instanceof Error
      ? new ORPCError("BAD_REQUEST", { message: error.message })
      : error;
  }
};

/** Without a worker name, `authorize` gets no `name` property. */
const toProcessingTarget = ({
  name,
  instanceId,
}: Pick<ProcessingStateDto, "name" | "instanceId">): Pick<
  ManagementAuthorizationInput,
  "name" | "instanceId"
> => (name === undefined ? { instanceId } : { name, instanceId });

const serializePage = async <Job>(
  { jobs: found, cursor, hasNextPage, hasPreviousPage }: Omit<CursorPage, "jobs"> & { jobs: Job[] },
  serialize: (job: Job) => Promise<JobDto>,
): Promise<JobCursorPageDto> => ({
  jobs: await Promise.all(found.map(serialize)),
  cursor,
  hasNextPage,
  hasPreviousPage,
});

const DENIAL_CODES: ReadonlySet<unknown> = new Set(["FORBIDDEN", "UNAUTHORIZED"]);

/** What the management API does, without its transport. Rejects with an `ORPCError` for clients. */
export const createManagementOperations = function createManagementOperations<TContext>(
  options: ManagementOptions<TContext>,
) {
  const policy = createManagementActionPolicy(options);

  const readProcessingState = async (name?: string): Promise<ProcessingStateDto> => {
    const getProcessingState = options.monque.getProcessingState?.bind(options.monque);

    if (!getProcessingState) {
      throw new ORPCError("FORBIDDEN", { message: "Processing state is unsupported" });
    }

    const state = await exposeError(async () => await getProcessingState(name));

    return {
      instanceId: state.instanceId,
      paused: state.paused,
      globallyPaused: state.globallyPaused,
      ...presentValues({ name: state.name }),
    };
  };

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
    await policy.requireAction(action, context, toProcessingTarget(input));
    const state = await readProcessingState(input.name);

    if (state.instanceId !== input.instanceId) {
      throw new ORPCError("CONFLICT", {
        message: "Scheduler instance changed; refresh before retrying",
      });
    }

    await exposeError(async () => {
      await mutate(input.name);
    });

    return await readProcessingState(input.name);
  };

  const capabilities = async (
    name: string | undefined,
    context: TContext,
  ): Promise<CapabilitiesDto> => {
    const state = options.monque.getProcessingState ? await readProcessingState(name) : undefined;

    return await policy.getCapabilities(context, state && toProcessingTarget(state));
  };

  const queueViews = async (
    filter: QueueViewQueryDto | undefined,
    context: TContext,
  ): Promise<QueueViewSummaryListDto> => {
    await policy.requireAction("read", context);
    const scope = filter?.name === undefined ? undefined : { name: filter.name };

    const summaries = await exposeError(
      async () => await options.monque.getQueueViewSummaries(scope),
    );

    // A collation on the collection can also match names that differ only in case.
    return toQueueViewSummaryListDto(
      scope ? summaries.filter((view) => view.name === scope.name) : summaries,
    );
  };

  const serializeSummary = async (
    job: Omit<PersistedJob, "data">,
    context: TContext,
  ): Promise<JobDto> => {
    const { uniqueKey, ...dto } = toJobSummaryDto(job);

    const serializeText =
      options.serializeText === undefined ? undefined : options.serializeText.bind(options);

    const serialize = async (
      field: ManagementTextSerializationInput["field"],
      text: string | null = null,
    ) =>
      serializeText && text !== null ? await serializeText({ field, text, job, context }) : text;

    return {
      ...dto,
      failureReason: await serialize("failureReason", dto.failureReason),
      ...presentValues({ uniqueKey: await serialize("uniqueKey", uniqueKey) }),
    };
  };

  const serializeJob = async (job: PersistedJob, context: TContext): Promise<JobDto> => {
    const dto = await serializeSummary(job, context);
    const serializers = options.serializePayloadByJobName;

    const named =
      serializers && Object.hasOwn(serializers, job.name)
        ? serializers[job.name]?.bind(serializers)
        : undefined;

    const serializePayload =
      named ??
      (options.serializePayload === undefined ? undefined : options.serializePayload.bind(options));

    const payload = await (serializePayload
      ? serializePayload({ job, context, payload: job.data })
      : job.data);

    // MongoDB leaves out an undefined payload if the client has `ignoreUndefined`.
    dto.payload = payload ?? null;

    return dto;
  };

  const readJobsPage = async (
    cursorOptions: CursorOptions,
    summary: boolean,
    context: TContext,
  ): Promise<JobCursorPageDto> => {
    if (summary) {
      return await serializePage(
        await exposeError(
          async () => await options.monque.getJobSummariesWithCursor(cursorOptions),
        ),
        async (job) => await serializeSummary(job, context),
      );
    }

    return await serializePage(
      await exposeError(async () => await options.monque.getJobsWithCursor(cursorOptions)),
      async (job) => await serializeJob(job, context),
    );
  };

  const jobs = async (input: JobListQueryDto, context: TContext): Promise<JobCursorPageDto> => {
    await policy.requireAction("read", context);

    return await readJobsPage(toJobCursorOptions(input), input.view === "summary", context);
  };

  const jobStats = async (input: JobStatsQueryDto, context: TContext): Promise<QueueStatsDto> => {
    await policy.requireAction("read", context);

    const filter = input.name === undefined ? undefined : { name: input.name };

    return toQueueStatsDto(
      await exposeError(async () => await options.monque.getQueueStats(filter)),
    );
  };

  /** The returned ID is normalized. */
  const findJob = async (
    idInput: string,
  ): Promise<{ readonly id: string; readonly job: PersistedJob | null }> => {
    const id = parseJobId(idInput);

    return { id, job: await exposeError(async () => await options.monque.getJob(idInput)) };
  };

  const readJob = async (idInput: string, context: TContext): Promise<JobDto> => {
    await policy.requireAction("read", context);
    const { job } = await findJob(idInput);

    if (!job) {
      throw jobNotFound();
    }

    return await serializeJob(job, context);
  };

  /** Make sure that the caller may change the job. The returned status is the one before `authorize`. */
  const authorizeJobMutation = async (
    action: Exclude<ManagementAction, "read">,
    idInput: string,
    context: TContext,
  ): Promise<{ readonly id: string; readonly status: PersistedJob["status"] }> => {
    const { id, job } = await findJob(idInput);
    // A facade can return an object that changes later.
    const status = job?.status;
    // A caller without the permission must not learn whether the job exists.
    await policy.requireAction(action, context, job ? { job } : {});

    if (status === undefined) {
      throw jobNotFound();
    }

    return { id, status };
  };

  const findJobMutator = (
    input: SingleJobMutationInput,
  ): ((id: string, status: PersistedJob["status"]) => Promise<PersistedJob | null>) | undefined => {
    const { monque } = options;

    if (input.action === "reschedule") {
      const runAt = new Date(input.nextRunAt);
      const rescheduleJob = monque.rescheduleJob?.bind(monque);

      return rescheduleJob && (async (id) => await rescheduleJob(id, runAt));
    }

    if (input.action === "setJobPriority") {
      const { priority } = input;
      const setJobPriority = monque.setJobPriority?.bind(monque);

      return setJobPriority && (async (id) => await setJobPriority(id, priority));
    }

    if (input.action === "retry") {
      const retryJob = monque.retryJob?.bind(monque);

      // Core retries failed and cancelled jobs, but the caller may only retry the job that `authorize` saw.
      return retryJob && (async (id, status) => await retryJob(id, { status }));
    }

    const cancelJob = monque.cancelJob?.bind(monque);

    return cancelJob && (async (id) => await cancelJob(id));
  };

  /** Returns a function that changes the job, if the caller has the permission. */
  const prepareJobMutation = async (
    input: SingleJobMutationInput,
    idInput: string,
    context: TContext,
  ): Promise<() => Promise<PersistedJob>> => {
    const mutate = policy.requireMutation(input.action, findJobMutator(input));
    const { id, status } = await authorizeJobMutation(input.action, idInput, context);

    return async () => {
      const updated = await exposeError(async () => await mutate(id, status));

      if (!updated) {
        throw jobNotFound();
      }

      return updated;
    };
  };

  const executeJobMutation = async (
    input: SingleJobMutationInput,
    idInput: string,
    context: TContext,
  ): Promise<void> => {
    const changeJob = await prepareJobMutation(input, idInput, context);
    await changeJob();
  };

  const mayRead = async (context: TContext): Promise<boolean> => {
    try {
      await policy.requireAction("read", context);

      return true;
    } catch (error) {
      if (error instanceof ORPCError && DENIAL_CODES.has(error.code)) {
        return false;
      }

      throw error;
    }
  };

  /** Without the permission to read, the result has no payload and no text that can repeat it. */
  const mutateJob = async (
    input: SingleJobMutationInput,
    idInput: string,
    context: TContext,
  ): Promise<JobDto> => {
    const changeJob = await prepareJobMutation(input, idInput, context);
    // An error of the hook must reach the client before the job changes.
    const readable = await mayRead(context);
    const job = await changeJob();

    if (readable) {
      return await serializeJob(job, context);
    }

    const { uniqueKey: _uniqueKey, ...dto } = toJobSummaryDto(job);

    return { ...dto, failureReason: null };
  };

  const executeJobDeletion = async (idInput: string, context: TContext): Promise<void> => {
    const remove = policy.requireMutation("delete", options.monque.deleteJob?.bind(options.monque));
    const { id, status } = await authorizeJobMutation("delete", idInput, context);

    // Core deletes jobs in every status, but the caller may only delete the job as `authorize` saw it.
    if (!(await exposeError(async () => await remove(id, { status })))) {
      throw jobNotFound();
    }
  };

  const deleteJob = async (idInput: string, context: TContext): Promise<DeleteJobDto> => {
    await executeJobDeletion(idInput, context);

    return { deleted: true };
  };

  const bulkJobMutation = async (
    action: "cancelBulk" | "retryBulk" | "deleteBulk",
    input: JobSelectorDto,
    context: TContext,
  ): Promise<BulkActionResultDto> => {
    const method = options.monque[ACTION_METHODS[action]]?.bind(options.monque);
    const mutate = policy.requireMutation(action, method);
    const selector = toJobSelector(input);
    await policy.requireAction(action, context, { selector });

    return toBulkActionResultDto(await exposeError(async () => await mutate(selector)));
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

  const health = async (): Promise<SchedulerHealthDto> => {
    const running = await options.monque.isRunning();

    return { status: running ? "ok" : "unavailable", scheduler: { running } };
  };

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
