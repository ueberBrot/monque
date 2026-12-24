import { InvalidCursorError, InvalidJobIdentifierError, JobStateError } from "@monque/core";
import type { BulkOperationResult, CursorOptions, JobSelector, PersistedJob } from "@monque/core";
import { COMMON_ERROR_STATUSES } from "@orpc/openapi";
import { ORPCError } from "@orpc/server";
import * as Effect from "effect/Effect";
import { forEach as forEachEffect } from "effect/Effect";

import { attempt, fromPromise } from "../effects.js";
import {
  toBulkActionResultDto,
  toDeleteJobDto,
  toJobSummaryDto,
  toJobSummaryPageDto,
  toQueueStatsDto,
  toQueueViewSummaryListDto,
  toSchedulerHealthDto,
} from "../mappers/index.js";
import type { NativeManagementOptions } from "../native.js";
import type {
  BulkActionResultDto,
  JobListQueryDto,
  JobSelectorDto,
  JobStatsQueryDto,
  ProcessingActionDto,
  ProcessingStateDto,
  QueueViewQueryDto,
  SelectedJobActionsDto,
} from "../schemas/index.js";
import { createManagementActionPolicy } from "../surface/action-policy.js";
import { parseObjectId, toJobCursorOptions, toJobSelector } from "../surface/request-mapping.js";
import type { ManagementAction } from "../surface/types.js";

const jobNotFoundMessage = "Job not found";

type BulkManagementAction = "cancelBulk" | "retryBulk" | "deleteBulk";

type BulkJobMutator<R> = (selector: JobSelector) => Effect.Effect<BulkOperationResult, unknown, R>;

type SingleJobMutationInput =
  | { action: "cancel" | "retry" }
  | { action: "reschedule"; nextRunAt: string }
  | { action: "setJobPriority"; priority: number };

type SingleJobMutator<R> = (id: string) => Effect.Effect<PersistedJob | null, unknown, R>;

type ManagementErrorCode = "BAD_REQUEST" | "FORBIDDEN" | "CONFLICT" | "NOT_FOUND";

const managementError = function managementError(code: ManagementErrorCode, message: string) {
  return Effect.fail(new ORPCError(code, { message }));
};

const mapJobStateConflict = function mapJobStateConflict<A, R>(
  operation: Effect.Effect<A, unknown, R>,
) {
  return operation.pipe(
    Effect.mapError((failure) =>
      failure instanceof JobStateError
        ? new ORPCError("CONFLICT", { message: failure.message })
        : failure,
    ),
  );
};

export const createNativeManagementOperations = function createNativeManagementOperations<
  TContext = unknown,
  R = never,
>(options: NativeManagementOptions<TContext, R>) {
  const policy = createManagementActionPolicy(options);

  const readProcessingState = Effect.fnUntraced(function* readProcessingState(
    name?: string,
  ): Effect.fn.Return<ProcessingStateDto, unknown, R> {
    if (!options.monque.getProcessingState) {
      return yield* managementError("FORBIDDEN", "Processing state is unsupported");
    }

    const state = yield* options.monque
      .getProcessingState(name)
      .pipe(
        Effect.mapError((error) =>
          error instanceof InvalidJobIdentifierError
            ? new ORPCError("BAD_REQUEST", { message: error.message })
            : error,
        ),
      );

    return yield* attempt(() => {
      const result: ProcessingStateDto = {
        instanceId: state.instanceId,
        paused: state.paused,
        globallyPaused: state.globallyPaused,
      };

      if (state.name !== undefined) {
        result.name = state.name;
      }

      return result;
    }).pipe(
      Effect.mapError((error) =>
        error instanceof InvalidJobIdentifierError
          ? new ORPCError("BAD_REQUEST", { message: error.message })
          : error,
      ),
    );
  });

  const processingState = Effect.fnUntraced(function* processingState(
    name: string | undefined,
    context: TContext,
  ) {
    yield* policy.requireAction("read", context);

    return yield* readProcessingState(name);
  });

  const processingAction = Effect.fnUntraced(function* processingAction(
    action: "pause" | "resume",
    input: ProcessingActionDto,
    context: TContext,
  ) {
    const mutate = options.monque[action];
    yield* policy.requireSupported(action);
    const supportedMutate = yield* policy.requireMutation(action, mutate);
    yield* policy.requireAction(action, context, {
      name: input.name,
      instanceId: input.instanceId,
    });
    const state = yield* readProcessingState(input.name);

    if (state.instanceId !== input.instanceId) {
      return yield* managementError(
        "CONFLICT",
        "Scheduler instance changed; refresh before retrying",
      );
    }

    yield* supportedMutate.call(options.monque, input.name);

    return yield* readProcessingState(input.name);
  });

  const capabilities = Effect.fnUntraced(function* capabilities(
    name: string | undefined,
    context: TContext,
  ) {
    const state = options.monque.getProcessingState ? yield* readProcessingState(name) : undefined;

    return yield* policy.getCapabilities(
      context,
      state ? { name: state.name, instanceId: state.instanceId } : {},
    );
  });

  const queueViews = Effect.fnUntraced(function* queueViews(
    filter: QueueViewQueryDto | undefined,
    context: TContext,
  ) {
    yield* policy.requireAction("read", context);
    const scope = filter?.name === undefined ? undefined : { name: filter.name };

    const summaries = yield* options.monque.getQueueViewSummaries(scope);

    // A collation on the collection can also match names that differ only in case.
    return yield* attempt(() =>
      toQueueViewSummaryListDto(
        scope ? summaries.filter((view) => view.name === scope.name) : summaries,
      ),
    );
  });

  const serializeJob = Effect.fnUntraced(function* serializeJob(
    job: PersistedJob,
    context: TContext,
  ) {
    const dto = yield* attempt(() => toJobSummaryDto(job));
    const jobName = job.name;
    const serializers = options.serializePayloadByJobName;

    const serializePayload =
      (serializers && Object.hasOwn(serializers, jobName) ? serializers[jobName] : undefined) ??
      options.serializePayload;

    dto.payload = serializePayload
      ? yield* serializePayload({ job, context, payload: job.data })
      : yield* fromPromise(() => job.data);

    return dto;
  });

  const readJobsPage = Effect.fnUntraced(function* readJobsPage(
    cursorOptions: CursorOptions,
    summary: boolean,
    context: TContext,
  ) {
    if (summary) {
      const page = yield* options.monque.getJobSummariesWithCursor(cursorOptions);

      return yield* attempt(() => toJobSummaryPageDto(page));
    }

    const page = yield* options.monque.getJobsWithCursor(cursorOptions);

    const persistedJobs = yield* attempt(() => page.jobs);

    const jobs = yield* forEachEffect(persistedJobs, (job) => serializeJob(job, context), {
      concurrency: "unbounded",
    });

    return yield* attempt(() => ({
      jobs,
      cursor: page.cursor,
      hasNextPage: page.hasNextPage,
      hasPreviousPage: page.hasPreviousPage,
    }));
  });

  const jobs = Effect.fnUntraced(function* jobs(input: JobListQueryDto, context: TContext) {
    yield* policy.requireAction("read", context);
    const cursorOptions = yield* attempt(() => toJobCursorOptions(input));

    if ("error" in cursorOptions) {
      return yield* managementError("BAD_REQUEST", cursorOptions.error);
    }

    return yield* readJobsPage(cursorOptions, input.view === "summary", context).pipe(
      Effect.mapError((error) =>
        error instanceof InvalidCursorError
          ? new ORPCError("BAD_REQUEST", { message: error.message })
          : error,
      ),
    );
  });

  const jobStats = Effect.fnUntraced(function* jobStats(
    input: JobStatsQueryDto,
    context: TContext,
  ) {
    yield* policy.requireAction("read", context);

    const stats = yield* options.monque.getQueueStats(
      input.name === undefined ? undefined : { name: input.name },
    );

    return yield* attempt(() => toQueueStatsDto(stats));
  });

  const resolvePersistedJob = Effect.fnUntraced(function* resolvePersistedJob(idInput: string) {
    const id = yield* attempt(() => parseObjectId(idInput));

    if ("error" in id) {
      return yield* managementError("BAD_REQUEST", id.error);
    }

    const job = yield* options.monque.getJob(idInput);

    if (!job) {
      return yield* managementError("NOT_FOUND", jobNotFoundMessage);
    }

    return { id: id.value, job };
  });

  const readJob = Effect.fnUntraced(function* readJob(idInput: string, context: TContext) {
    yield* policy.requireAction("read", context);
    const { job } = yield* resolvePersistedJob(idInput);

    return yield* serializeJob(job, context);
  });

  const resolveSingleJobTarget = Effect.fnUntraced(function* resolveSingleJobTarget(
    action: Exclude<ManagementAction, "read">,
    idInput: string,
    context: TContext,
  ) {
    const { id, job } = yield* resolvePersistedJob(idInput);
    yield* policy.requireAction(action, context, { job });

    return yield* attempt(() => id.toHexString());
  });

  const resolveJobMutator = function resolveJobMutator(
    input: SingleJobMutationInput,
  ): SingleJobMutator<R> | undefined {
    switch (input.action) {
      case "cancel": {
        return options.monque.cancelJob?.bind(options.monque);
      }

      case "retry": {
        return options.monque.retryJob?.bind(options.monque);
      }

      case "reschedule": {
        const runAt = new Date(input.nextRunAt);
        const rescheduleJob = options.monque.rescheduleJob?.bind(options.monque);

        return rescheduleJob === undefined ? undefined : (id) => rescheduleJob(id, runAt);
      }

      case "setJobPriority": {
        const { priority } = input;
        const setJobPriority = options.monque.setJobPriority?.bind(options.monque);

        return setJobPriority === undefined ? undefined : (id) => setJobPriority(id, priority);
      }

      default: {
        return undefined;
      }
    }
  };

  const executeJobMutation = Effect.fnUntraced(function* executeJobMutation(
    input: SingleJobMutationInput,
    idInput: string,
    context: TContext,
  ) {
    const mutate = yield* attempt(() => resolveJobMutator(input));
    const supportedMutate = yield* policy.requireMutation(input.action, mutate);
    const id = yield* resolveSingleJobTarget(input.action, idInput, context);
    const job = yield* mapJobStateConflict(supportedMutate(id));

    if (!job) {
      return yield* managementError("NOT_FOUND", jobNotFoundMessage);
    }

    return job;
  });

  const mutateJob = Effect.fnUntraced(function* mutateJob(
    input: SingleJobMutationInput,
    idInput: string,
    context: TContext,
  ) {
    const job = yield* executeJobMutation(input, idInput, context);

    return yield* serializeJob(job, context);
  });

  const executeJobDeletion = Effect.fnUntraced(function* executeJobDeletion(
    idInput: string,
    context: TContext,
  ) {
    const mutate = yield* attempt(() => options.monque.deleteJob?.bind(options.monque));
    const supportedMutate = yield* policy.requireMutation("delete", mutate);

    const id = yield* resolveSingleJobTarget("delete", idInput, context);
    const deleted = yield* supportedMutate(id);

    if (!deleted) {
      return yield* managementError("NOT_FOUND", jobNotFoundMessage);
    }

    return yield* Effect.void;
  });

  const deleteJob = Effect.fnUntraced(function* deleteJob(idInput: string, context: TContext) {
    yield* executeJobDeletion(idInput, context);

    return toDeleteJobDto();
  });

  const bulkJobMutation = Effect.fnUntraced(function* bulkJobMutation(
    action: BulkManagementAction,
    input: JobSelectorDto,
    context: TContext,
  ) {
    const method = {
      cancelBulk: "cancelJobs",
      retryBulk: "retryJobs",
      deleteBulk: "deleteJobs",
    } as const;

    const mutate: BulkJobMutator<R> | undefined = options.monque[method[action]]?.bind(
      options.monque,
    );

    const supportedMutate = yield* policy.requireMutation(action, mutate);
    const selector = yield* attempt(() => toJobSelector(input));
    yield* policy.requireAction(action, context, { selector });

    const result = yield* mapJobStateConflict(supportedMutate(selector));

    return yield* attempt(() => toBulkActionResultDto(result));
  });

  const runJobAction = (
    input: SelectedJobActionsDto,
    id: string,
    context: TContext,
  ): Effect.Effect<unknown, unknown, R> => {
    if (input.action === "delete") {
      return executeJobDeletion(id, context);
    }

    if (input.action === "priority") {
      return executeJobMutation(
        { action: "setJobPriority", priority: input.priority },
        id,
        context,
      );
    }

    return input.action === "reschedule"
      ? executeJobMutation(input, id, context)
      : executeJobMutation({ action: input.action }, id, context);
  };

  /** Resolves to the bulk error entry, or null when the action succeeded. */
  const attemptJobAction = (input: SelectedJobActionsDto, id: string, context: TContext) =>
    runJobAction(input, id, context).pipe(
      Effect.match({
        onSuccess: () => null,
        onFailure: (failure) => {
          if (!(failure instanceof ORPCError)) {
            return { jobId: id, status: 500, error: "Job action failed" };
          }

          const known = Object.entries(COMMON_ERROR_STATUSES).find(
            ([code]) => code === failure.code,
          );

          return { jobId: id, status: known?.[1] ?? 400, error: failure.message };
        },
      }),
    );

  const selectedJobActions = Effect.fnUntraced(function* selectedJobActions(
    input: SelectedJobActionsDto,
    context: TContext,
  ): Effect.fn.Return<BulkActionResultDto, unknown, R> {
    let capability: ManagementAction;

    if (input.action === "priority") {
      capability = "setJobPriority";
    } else if (input.action === "reschedule") {
      capability = "reschedule";
    } else {
      capability = `${input.action}Bulk`;
    }

    yield* policy.requireSupported(capability);

    const ids = [
      ...new Set(input.ids.map((id) => (/^[a-fA-F0-9]{24}$/u.test(id) ? id.toLowerCase() : id))),
    ];

    yield* policy.requireAction(capability, context, { ids });

    const failures = yield* forEachEffect(ids, (id) => attemptJobAction(input, id, context), {
      concurrency: 5,
    });

    const errors = failures.filter((failure) => failure !== null);

    return { count: ids.length - errors.length, errors };
  });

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
    job: readJob,
    health: () => options.monque.isHealthy.pipe(Effect.map(toSchedulerHealthDto)),
  };
};
