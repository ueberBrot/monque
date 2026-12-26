import { ORPCError } from "@orpc/server";

import { mapConcurrently } from "../concurrency.js";
import { CapabilityActionsDtoSchema } from "../schemas/index.js";
import type { CapabilitiesDto } from "../schemas/index.js";
import type {
  ManagementAction,
  ManagementAuthorizationInput,
  ManagementMonque,
  ManagementOptions,
} from "./types.js";

const unsupportedActionReason = "Unsupported action";

const MANAGEMENT_ACTIONS = CapabilityActionsDtoSchema.keyof().options;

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

    // `null` from an untyped caller must fail, not allow every action.
    if (denial !== undefined || options.authorize === undefined) {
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
    const limit = options.parallelCapabilityChecks === true ? MANAGEMENT_ACTIONS.length : 1;

    const allowed = await mapConcurrently(MANAGEMENT_ACTIONS, limit, async (action) => {
      const denial = await getActionDenial(
        action,
        context,
        action === "pause" || action === "resume" ? processingTarget : {},
        isManagementActionSupported(options.monque, action),
      );

      return [action, denial === undefined] as const;
    });

    return { readOnly, actions: CapabilityActionsDtoSchema.parse(Object.fromEntries(allowed)) };
  };

  return { getCapabilities, requireAction, requireSupported, requireMutation };
};
