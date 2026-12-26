import { implement, ORPCError } from "@orpc/server";
import type { ContractedRouter } from "@orpc/server";

import { createManagementOperations } from "../operations/index.js";
import type { ManagementOptions } from "../operations/index.js";
import { managementContract } from "./contract.js";
import type { ManagementContract } from "./contract.js";

/** Context of a handler call. The hooks receive `managementContext` as `context`. */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- The public oRPC context permits arbitrary framework-owned properties.
export type ManagementOpenApiContext<TContext = unknown> = Record<string, unknown> & {
  managementContext?: TContext;
};

/**
 * Type of the router that `createManagementRouter()` returns.
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export type ManagementRouter<TContext = unknown> = ContractedRouter<
  ManagementContract,
  ManagementOpenApiContext<TContext>
>;

const usesManagementContext = <TContext>(options: ManagementOptions<TContext>): boolean =>
  options.authorize !== undefined ||
  options.serializePayload !== undefined ||
  options.serializeText !== undefined ||
  Object.getOwnPropertyNames(options.serializePayloadByJobName ?? {}).length > 0;

/** `null` from an untyped caller must not turn off a check. */
const rejectNullOptions = <TContext>(options: ManagementOptions<TContext>): void => {
  for (const name of [
    "allowedHosts",
    "authorize",
    "readOnly",
    "serializePayload",
    "serializePayloadByJobName",
    "serializeText",
  ] as const) {
    const option: unknown = options[name];

    if (option === null) {
      throw new TypeError(`${name} must not be null`);
    }
  }
};

/**
 * Creates an oRPC router for `managementContract`.
 *
 * The router does not check the request origin, `allowedHosts` or the body size.
 * `createManagementSurface()` does.
 *
 * This export is unstable. It uses types of oRPC 2, which is still in beta, so a minor release can
 * change it.
 */
export const createManagementRouter = function createManagementRouter<TContext = unknown>(
  options: ManagementOptions<TContext>,
): ManagementRouter<TContext> {
  rejectNullOptions(options);

  const os = implement(managementContract).$context<ManagementOpenApiContext<TContext>>();
  const operations = createManagementOperations(options);
  const requireContext = usesManagementContext(options);

  const contextOf = ({ managementContext }: ManagementOpenApiContext<TContext>): TContext => {
    if (requireContext && managementContext === undefined) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message:
          "The request has no managementContext. Pass it to handle(), because a hook of the Management Surface reads it.",
      });
    }

    // SAFETY: The context can only be missing when no hook reads it.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Keeps `TContext` free of `undefined` in the hooks.
    return managementContext as TContext;
  };

  return os.router({
    processingState: os.processingState.handler(
      async ({ input, context }) =>
        await operations.processingState(input?.name, contextOf(context)),
    ),
    pauseProcessing: os.pauseProcessing.handler(
      async ({ input, context }) =>
        await operations.processingAction("pause", input, contextOf(context)),
    ),
    resumeProcessing: os.resumeProcessing.handler(
      async ({ input, context }) =>
        await operations.processingAction("resume", input, contextOf(context)),
    ),
    selectedJobActions: os.selectedJobActions.handler(
      async ({ input, context, signal }) =>
        await operations.selectedJobActions(input, contextOf(context), signal),
    ),
    health: os.health.handler(async () => await operations.health()),
    capabilities: os.capabilities.handler(
      async ({ input, context }) => await operations.capabilities(input?.name, contextOf(context)),
    ),
    queueViews: os.queueViews.handler(
      async ({ input, context }) => await operations.queueViews(input, contextOf(context)),
    ),
    jobs: os.jobs.handler(
      async ({ input, context }) => await operations.jobs(input, contextOf(context)),
    ),
    jobStats: os.jobStats.handler(
      async ({ input, context }) => await operations.jobStats(input, contextOf(context)),
    ),
    job: os.job.handler(
      async ({ input, context }) => await operations.job(input.params.id, contextOf(context)),
    ),
    cancelJob: os.cancelJob.handler(
      async ({ input, context }) =>
        await operations.mutateJob({ action: "cancel" }, input.params.id, contextOf(context)),
    ),
    retryJob: os.retryJob.handler(
      async ({ input, context }) =>
        await operations.mutateJob({ action: "retry" }, input.params.id, contextOf(context)),
    ),
    rescheduleJob: os.rescheduleJob.handler(
      async ({ input: { body, params }, context }) =>
        await operations.mutateJob(
          { action: "reschedule", nextRunAt: body.nextRunAt },
          params.id,
          contextOf(context),
        ),
    ),
    setJobPriority: os.setJobPriority.handler(
      async ({ input: { body, params }, context }) =>
        await operations.mutateJob(
          { action: "setJobPriority", priority: body.priority },
          params.id,
          contextOf(context),
        ),
    ),
    deleteJob: os.deleteJob.handler(
      async ({ input, context }) => await operations.deleteJob(input.params.id, contextOf(context)),
    ),
    cancelJobs: os.cancelJobs.handler(
      async ({ input, context }) =>
        await operations.bulkJobMutation("cancelBulk", input, contextOf(context)),
    ),
    retryJobs: os.retryJobs.handler(
      async ({ input, context }) =>
        await operations.bulkJobMutation("retryBulk", input, contextOf(context)),
    ),
    deleteJobs: os.deleteJobs.handler(
      async ({ input, context }) =>
        await operations.bulkJobMutation("deleteBulk", input, contextOf(context)),
    ),
  });
};
