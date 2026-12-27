import { implement, ORPCError } from "@orpc/server";

import { errorCodeOf, ManagementError } from "../errors.js";
import { createManagementOperations } from "../operations/index.js";
import type { ManagementOptions } from "../operations/index.js";
import { managementContract } from "./contract.js";

/** What the handler passes to the router for each request. */
export interface RequestContext<TContext> {
  hookContext: TContext;
  /** Why the API must reject the request, for example because of its origin. */
  denial?: string | undefined;
}

interface Call<TInput, TContext> {
  input: TInput;
  context: RequestContext<TContext>;
  signal?: AbortSignal | undefined;
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A hook or a scheduler can throw any value.
const toRouterError = (error: unknown) => {
  if (error instanceof ManagementError) {
    return new ORPCError(errorCodeOf(error), { message: error.message, cause: error });
  }

  // oRPC shows its own errors to the client, also one from another API that a hook calls.
  return error instanceof ORPCError
    ? new Error("A hook or the scheduler failed", { cause: error })
    : error;
};

/** Creates the handler of a route from an operation. */
const answer =
  <TInput, TContext, TOutput>(
    operation: (input: TInput, context: TContext, signal?: AbortSignal) => Promise<TOutput>,
  ) =>
  async ({ input, context, signal }: Call<TInput, TContext>): Promise<TOutput> => {
    try {
      return await operation(input, context.hookContext, signal);
    } catch (error) {
      throw toRouterError(error);
    }
  };

export const createManagementRouter = function createManagementRouter<TContext>(
  options: ManagementOptions<TContext>,
) {
  const os = implement(managementContract).$context<RequestContext<TContext>>();
  const operations = createManagementOperations(options);

  return os.router({
    processingState: os.processingState.handler(answer(operations.processingState)),
    pauseProcessing: os.pauseProcessing.handler(
      answer(async (input, context) => await operations.processingAction("pause", input, context)),
    ),
    resumeProcessing: os.resumeProcessing.handler(
      answer(async (input, context) => await operations.processingAction("resume", input, context)),
    ),
    selectedJobActions: os.selectedJobActions.handler(answer(operations.selectedJobActions)),
    health: os.health.handler(answer(operations.health)),
    capabilities: os.capabilities.handler(answer(operations.capabilities)),
    queueViews: os.queueViews.handler(answer(operations.queueViews)),
    jobs: os.jobs.handler(answer(operations.jobs)),
    jobStats: os.jobStats.handler(answer(operations.jobStats)),
    job: os.job.handler(
      answer(async ({ params }, context) => await operations.job(params.id, context)),
    ),
    cancelJob: os.cancelJob.handler(
      answer(
        async ({ params }, context) =>
          await operations.mutateJob({ action: "cancel" }, params.id, context),
      ),
    ),
    retryJob: os.retryJob.handler(
      answer(
        async ({ params }, context) =>
          await operations.mutateJob({ action: "retry" }, params.id, context),
      ),
    ),
    rescheduleJob: os.rescheduleJob.handler(
      answer(
        async ({ body: { nextRunAt }, params }, context) =>
          await operations.mutateJob({ action: "reschedule", nextRunAt }, params.id, context),
      ),
    ),
    setJobPriority: os.setJobPriority.handler(
      answer(
        async ({ body: { priority }, params }, context) =>
          await operations.mutateJob({ action: "setJobPriority", priority }, params.id, context),
      ),
    ),
    deleteJob: os.deleteJob.handler(
      answer(async ({ params }, context) => await operations.deleteJob(params.id, context)),
    ),
    cancelJobs: os.cancelJobs.handler(
      answer(
        async (input, context) => await operations.bulkJobMutation("cancelBulk", input, context),
      ),
    ),
    retryJobs: os.retryJobs.handler(
      answer(
        async (input, context) => await operations.bulkJobMutation("retryBulk", input, context),
      ),
    ),
    deleteJobs: os.deleteJobs.handler(
      answer(
        async (input, context) => await operations.bulkJobMutation("deleteBulk", input, context),
      ),
    ),
  });
};
