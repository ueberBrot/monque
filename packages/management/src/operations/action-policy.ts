import { ORPCError } from "@orpc/server";

import { mapConcurrently } from "../concurrency.js";
import type { CapabilitiesDto, CapabilityActionsDto } from "../schemas/index.js";
import type {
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

/** Scheduler method that runs each action. */
export const ACTION_METHODS = {
  cancel: "cancelJob",
  cancelBulk: "cancelJobs",
  retry: "retryJob",
  retryBulk: "retryJobs",
  reschedule: "rescheduleJob",
  setJobPriority: "setJobPriority",
  delete: "deleteJob",
  deleteBulk: "deleteJobs",
  pause: "pause",
  resume: "resume",
} as const satisfies Record<Exclude<ManagementAction, "read">, keyof ManagementMonque>;

type ManagementActionTarget = Omit<ManagementAuthorizationInput, "action" | "context">;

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
  if (action === "read") {
    return true;
  }

  const controlsProcessing = action === "pause" || action === "resume";

  return (
    monque[ACTION_METHODS[action]] !== undefined &&
    (!controlsProcessing || monque.getProcessingState !== undefined)
  );
};

/** Shares capability decisions and enforcement for one mounted Management Surface. */
export const createManagementActionPolicy = function createManagementActionPolicy<TContext>(
  options: ManagementOptions<TContext>,
) {
  const getSupportDenial = function getSupportDenial(
    action: ManagementAction,
    supported = true,
  ): string | undefined {
    if (action !== "read" && options.readOnly === true) {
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

    if (await options.authorize({ ...target, action, context })) {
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
