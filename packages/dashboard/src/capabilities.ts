import type { CapabilitiesDto, CapabilityActionsDto } from "@monque/management/contract";

const CAPABILITY_LABELS = [
  ["read", "Read access"],
  ["cancel", "Cancel job"],
  ["cancelBulk", "Cancel selected jobs"],
  ["retry", "Retry job"],
  ["retryBulk", "Retry selected jobs"],
  ["reschedule", "Reschedule job"],
  ["setJobPriority", "Change job priority"],
  ["delete", "Delete job"],
  ["deleteBulk", "Delete selected jobs"],
  ["pause", "Pause processing"],
  ["resume", "Resume processing"],
] as const satisfies readonly (readonly [keyof CapabilityActionsDto, string])[];

interface DashboardCapabilityState {
  readonly action: (typeof CAPABILITY_LABELS)[number][0];
  readonly available: boolean;
  readonly label: string;
  readonly reason: string;
}

const getCapabilityReason = (available: boolean, readOnly: boolean): string => {
  if (available) {
    return "Available to you.";
  }

  return readOnly
    ? "This dashboard is read-only."
    : "Your host application has not enabled this action for you.";
};

export const listDashboardCapabilityStates = (
  capabilities: CapabilitiesDto,
): readonly DashboardCapabilityState[] =>
  CAPABILITY_LABELS.map(([action, label]) => {
    const available = capabilities.actions[action];
    const reason = getCapabilityReason(available, capabilities.readOnly && action !== "read");

    return { action, available, label, reason };
  });
