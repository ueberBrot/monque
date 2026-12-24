import type { JobSelector, PersistedJob } from "@monque/core";
import { ORPCError } from "@orpc/server";

import { mapConcurrently } from "../concurrency.js";
import type {
  CapabilitiesDto,
  CapabilityActionsDto,
  ManagementAction,
  ManagementAuthorizationInput,
  ManagementMonque,
  ManagementOptions,
} from "./types.js";

const unsupportedActionReason = "Unsupported action";

const DEFAULT_CAPABILITY_ACTIONS = {
  read: false,
  cancel: false,
  cancelBulk: false,
  retry: false,
  retryBulk: false,
  reschedule: false,
  setJobPriority: false,
  delete: false,
  deleteBulk: false,
  pause: false,
  resume: false,
} satisfies CapabilityActionsDto & Record<ManagementAction, boolean>;

const MANAGEMENT_ACTIONS = [
  "read",
  "cancel",
  "cancelBulk",
  "retry",
  "retryBulk",
  "reschedule",
  "setJobPriority",
  "delete",
  "deleteBulk",
  "pause",
  "resume",
] as const satisfies readonly ManagementAction[];

interface ManagementActionTarget {
  name?: string | undefined;
  instanceId?: string | undefined;
  job?: PersistedJob | undefined;
  selector?: JobSelector | undefined;
  ids?: readonly string[] | undefined;
}

const forbidden = (message: string) => new ORPCError("FORBIDDEN", { message });

const requireAllowed = (denial: string | undefined): void => {
  if (denial !== undefined) {
    throw forbidden(denial);
  }
};

const isManagementActionSupported = function isManagementActionSupported(
  monque: ManagementMonque,
  action: ManagementAction,
): boolean {
  switch (action) {
    case "read": {
      return true;
    }

    case "pause":
    case "resume": {
      return monque.getProcessingState !== undefined && monque[action] !== undefined;
    }

    case "cancel": {
      return monque.cancelJob !== undefined;
    }

    case "cancelBulk": {
      return monque.cancelJobs !== undefined;
    }

    case "retry": {
      return monque.retryJob !== undefined;
    }

    case "retryBulk": {
      return monque.retryJobs !== undefined;
    }

    case "setJobPriority": {
      return monque.setJobPriority !== undefined;
    }

    case "reschedule": {
      return monque.rescheduleJob !== undefined;
    }

    case "delete": {
      return monque.deleteJob !== undefined;
    }

    case "deleteBulk": {
      return monque.deleteJobs !== undefined;
    }

    default: {
      return false;
    }
  }
};

/** Shares capability decisions and enforcement for one mounted Management Surface. */
export const createManagementActionPolicy = function createManagementActionPolicy<TContext>(
  options: ManagementOptions<TContext>,
) {
  const getSupportDenial = function getSupportDenial(
    action: ManagementAction,
    supported = true,
  ): string | undefined {
    if (options.readOnly === true && action !== "read") {
      return "Management surface is read-only";
    }

    return supported ? undefined : unsupportedActionReason;
  };

  const getActionDenial = async (
    action: ManagementAction,
    context: TContext,
    target: ManagementActionTarget = {},
    supported = true,
  ): Promise<string | undefined> => {
    const denial = getSupportDenial(action, supported);

    if (denial !== undefined || !options.authorize) {
      return denial;
    }

    const input: ManagementAuthorizationInput<TContext> = {
      action,
      context,
      job: target.job,
      selector: target.selector,
      ids: target.ids,
    };

    if (target.name !== undefined) {
      input.name = target.name;
    }

    if (target.instanceId !== undefined) {
      input.instanceId = target.instanceId;
    }

    if (await options.authorize(input)) {
      return undefined;
    }

    return action === "read" ? "Read access denied" : "Action denied";
  };

  const requireAction = async (
    action: ManagementAction,
    context: TContext,
    target: ManagementActionTarget = {},
  ): Promise<void> => {
    requireAllowed(await getActionDenial(action, context, target));
  };

  /** Processing and selected actions reject missing support before checking read-only mode. */
  const requireSupported = (action: ManagementAction): void => {
    if (!isManagementActionSupported(options.monque, action)) {
      throw forbidden(unsupportedActionReason);
    }
  };

  const requireMutation = <TMutator>(
    action: Exclude<ManagementAction, "read">,
    mutate: TMutator | undefined,
  ): TMutator => {
    requireAllowed(getSupportDenial(action));

    if (mutate === undefined) {
      throw forbidden(unsupportedActionReason);
    }

    return mutate;
  };

  const getCapabilities = async (
    context: TContext,
    processingTarget: ManagementActionTarget = {},
  ): Promise<CapabilitiesDto> => {
    const readOnly = options.readOnly ?? false;
    const actions: CapabilityActionsDto = { ...DEFAULT_CAPABILITY_ACTIONS };
    const limit = options.parallelCapabilityChecks === true ? MANAGEMENT_ACTIONS.length : 1;

    await mapConcurrently(MANAGEMENT_ACTIONS, limit, async (action) => {
      const denial = await getActionDenial(
        action,
        context,
        action === "pause" || action === "resume" ? processingTarget : {},
        isManagementActionSupported(options.monque, action),
      );

      actions[action] = denial === undefined;
    });

    return { readOnly, actions };
  };

  return { getCapabilities, requireAction, requireSupported, requireMutation };
};
